"""Central orchestration engine: the experiment clock, the agent schedule, the strategy
pipeline (signal -> proposal -> Risk Manager -> paper execution) and restart recovery."""
from __future__ import annotations

import threading
import time
import traceback
from datetime import datetime, timedelta, timezone

import numpy as np
from sqlalchemy import func, select

from . import indicators as ti
from .agents import build_agents
from .broker import BrokerError, PaperBroker
from .config import Settings, validate_paper_only
from .data.base import TF_SECONDS
from .data.hub import DataHub
from .db import Database, EquitySnapshot, Position, Signal, Strategy, utcnow
from .instruments import BY_SYMBOL, is_market_open
from .lab import Lab
from .scalper import Scalper
from .risk import Proposal, RiskManager
from .strategies import Data, signals as strategy_signals

DEFAULT_STATE = {"consensus_halted": False, "consensus_ts": None, "financing_ts": None, "explore_halted": False, "status": "idle", "started_at": None, "ends_at": None, "flatten": False,
                 "halt_reason": None, "peak_equity": None, "max_drawdown": 0.0,
                 "day": None, "day_start_equity": None}


def default_providers(settings: Settings) -> dict:
    from .data.ccxt_provider import CcxtProvider
    from .data.yahoo_provider import YahooProvider
    return {"ccxt": CcxtProvider(settings.crypto_exchanges, settings.crypto_history_exchanges, settings.crypto_prefer_exchange), "yahoo": YahooProvider()}


class Engine:
    def __init__(self, settings: Settings, providers: dict | None = None, clock=None):
        validate_paper_only(settings)
        self.s = settings
        self._clock = clock or utcnow
        self.db = Database(settings.db_path)
        self.hub = DataHub(settings, providers if providers is not None else default_providers(settings))
        self.broker = PaperBroker(settings, self.db, self.hub)
        self.risk = RiskManager(settings, self.db, self.hub, self.broker)
        self.lab = Lab(settings, self.db, self.hub)
        self.scalper = Scalper(self)
        self.lab.on_finish = self.deploy
        self.lab.revalidate = self._active_configs
        self.agents = build_agents()
        self.market_stats: dict[str, dict] = {}
        self.agent_scores: dict[str, dict] = {}
        self.focus: list[str] = []
        self.loop_lag = 0.0
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_snapshot = 0.0
        self._incident_seen: dict[str, float] = {}
        self.state = {**DEFAULT_STATE, **(self.db.get("experiment") or {})}
        self._recover()

    # --- time / state -----------------------------------------------------------------
    def now(self) -> datetime:
        return self._clock()

    def _save(self):
        self.db.set("experiment", self.state)

    def _recover(self):
        """After a restart: keep the same experiment and clock; record the downtime."""
        hb = self.db.get("heartbeat")
        if self.state["status"] in ("running", "paused") and hb:
            gap = (self.now() - datetime.fromisoformat(hb)).total_seconds()
            self.db.incident("warning", "supervisor",
                             f"application restarted; experiment resumed as '{self.state['status']}' after "
                             f"{gap / 60:.1f} min offline (no trades or prices were simulated during the gap)",
                             recovered=True)

    def incident(self, severity: str, component: str, message: str, every: float = 900.0):
        """Record an incident, suppressing identical repeats within `every` seconds."""
        key = f"{component}:{message[:120]}"
        if time.monotonic() - self._incident_seen.get(key, -1e9) < every:
            return
        self._incident_seen[key] = time.monotonic()
        self.db.incident(severity, component, message)

    # --- controls ---------------------------------------------------------------------
    def control(self, action: str, confirm: bool = False, options: dict | None = None) -> tuple[bool, str]:
        with self._lock:
            st, now = self.state, self.now()
            status = st["status"]
            if action == "start":
                if status in ("running", "paused"):
                    return False, f"experiment already {status}"
                if status == "completed":
                    return False, "experiment completed — use RESET PAPER PORTFOLIO to begin a new one"
                if status == "idle":
                    st.update(started_at=now.isoformat(),
                              ends_at=(now + timedelta(days=self.s.duration_days)).isoformat())
                    msg = f"experiment started: €{self.s.initial_capital:,.0f} paper capital, {self.s.duration_days:g} days"
                else:
                    if now >= datetime.fromisoformat(st["ends_at"]):
                        return False, "experiment clock has expired — use RESET PAPER PORTFOLIO"
                    msg = "experiment restarted on the same clock"
                st.update(status="running", flatten=False, halt_reason=None)
            elif action == "pause":
                if status != "running":
                    return False, "not running"
                st["status"] = "paused"
                msg = "paused: no new trades; stops and targets stay active; the clock keeps running"
            elif action == "resume":
                if status != "paused":
                    return False, "not paused"
                st["status"] = "running"
                msg = "resumed"
            elif action == "stop":
                if status not in ("running", "paused"):
                    return False, "not running"
                st.update(status="stopped", flatten=True, halt_reason="stopped by user")
                msg = "stopped: open positions are closed as soon as a fresh market price is available"
            elif action == "emergency_stop":
                if not confirm:
                    return False, "confirmation required"
                st.update(status="halted", flatten=True, halt_reason="EMERGENCY STOP")
                self.lab.stop()
                self._save()
                closed = self.broker.mark_and_check(now, flatten=True)
                left = len(self.broker.open_positions("live"))
                msg = (f"EMERGENCY STOP: trading halted, {len(closed)} positions closed"
                       + (f", {left} on closed/stale markets will close at the first fresh price" if left else ""))
                self.db.incident("error", "supervisor", msg)
            elif action == "run_experiments":
                opt = options or {}
                classes, tfs = opt.get("asset_classes"), opt.get("timeframes")
                if not self.lab.start(classes=classes, timeframes=tfs):
                    return False, "the strategy lab is already running"
                scope = f" on {', '.join(classes)}" if classes else ""
                return True, f"strategy lab started: {self.s.lab_target:,} experiments{scope}"
            elif action == "kickstart":
                if not confirm:
                    return False, "confirmation required"
                if status != "running":
                    return False, "not running"
                o = options or {}
                opened = self.kickstart(now, count=int(o.get("count", 3)), timeframe=o.get("timeframe", "15m"),
                                        stop_mult=float(o.get("stop_atr", 2.0)), rr=float(o.get("rr", 1.5)),
                                        hours=float(o.get("hours", 6.0)), weight=o.get("weight"))
                msg = ("kick-start: opened " + ", ".join(opened)) if opened else "kick-start: no trade could be opened (see risk decisions)"
            elif action == "reset":
                if not confirm:
                    return False, "confirmation required"
                if status in ("running", "paused"):
                    return False, "stop the experiment before resetting"
                self.broker.reset()
                self.state = dict(DEFAULT_STATE)
                self.risk.approved = self.risk.rejected = 0
                msg = f"paper portfolio reset to €{self.s.initial_capital:,.0f}; lab experiments kept"
            else:
                return False, f"unknown action '{action}'"
            self._save()
            self.db.incident("info", "control", f"{action}: {msg}")
            for a in self.agents:
                if a.id in ("optimizer", "risk", "execution", "performance", "supervisor"):
                    a._next = 0.0            # react to the new state on the very next cycle
            self._wake.set()
            return True, msg

    # --- main loop --------------------------------------------------------------------
    def start_thread(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="engine", daemon=True)
        self._thread.start()

    def shutdown(self):
        self._stop.set()
        self._wake.set()
        self.lab.stop()
        if self._thread:
            self._thread.join(timeout=15)

    def _run(self):
        while not self._stop.is_set():
            t0 = time.monotonic()
            try:
                self.cycle()
            except Exception as e:      # the loop must survive anything; the supervisor reports it
                self.incident("error", "engine", f"cycle failed: {type(e).__name__}: {e} | "
                              + traceback.format_exc().strip().splitlines()[-2].strip(), every=120)
            self.loop_lag = time.monotonic() - t0
            self._wake.wait(max(1.0, self.s.cycle_seconds - self.loop_lag))
            self._wake.clear()

    def cycle(self):
        """One engine cycle. Network calls run OUTSIDE the lock so dashboard controls
        (pause, emergency stop...) never wait behind a slow or failing data provider."""
        now = self.now()
        for e in self.hub.refresh_quotes(now):
            self.incident("warning", "data", e)
        with self._lock:
            st = self.state
            if st["status"] != "idle":
                for pos, reason in self.broker.mark_and_check(now, flatten=st["flatten"]):
                    if pos.book == "live":
                        self.db.incident("info", "execution",
                                         f"closed {pos.instrument} ({reason}): net €{pos.realized_pnl_eur:+.2f}")
                if st["flatten"] and not self.broker.open_positions(None):
                    st["flatten"] = False
                self._leverage_housekeeping(now)
                self._track_equity(now)
            if st["status"] in ("running", "paused") and now >= datetime.fromisoformat(st["ends_at"]):
                self._complete(now)
            self._save()
        for agent in self.agents:
            if self._stop.is_set():
                return
            if agent.due():
                self.run_agent(agent)
        if self.state["status"] == "running":
            self.evaluate_strategies(self.now())
            try:
                self.scalper.step(self.now())
            except Exception as e:          # the scalper must never take the engine loop down
                self.incident("error", "scalper", f"{type(e).__name__}: {e}"[:300], every=300)
            with self._lock:
                self.consensus_trader(self.now())
        with self._lock:
            self._save()

    def _leverage_housekeeping(self, now: datetime):
        """Interest on borrowed cash, and the margin call when equity gets too thin."""
        if not self.s.allow_leverage:
            return
        last = self.state.get("financing_ts")
        self.state["financing_ts"] = now.isoformat()
        if last:
            dt = (now - datetime.fromisoformat(last)).total_seconds()
            if 0 < dt < 6 * 3600:            # never charge for time the app was not running
                self.broker.accrue_financing(dt, now)
        acct = self.broker.account()
        if acct["invested"] > 0 and self.state["status"] == "running" and \
                acct["equity"] < self.s.liquidation_margin * acct["positions_value"]:
            self.state.update(status="halted", flatten=True,
                              halt_reason=f"MARGIN CALL: equity €{acct['equity']:.2f} below {self.s.liquidation_margin:.0%} of exposure")
            self.broker.mark_and_check(now, flatten=True)
            self.db.incident("error", "risk", self.state["halt_reason"] + " — all positions force-closed, trading halted")

    def _track_equity(self, now: datetime):
        st = self.state
        acct = self.broker.account()
        eq = acct["equity"]
        st["peak_equity"] = max(st["peak_equity"] or eq, eq)
        st["max_drawdown"] = max(st["max_drawdown"], 1 - eq / st["peak_equity"])
        day = now.strftime("%Y-%m-%d")
        if st["day"] != day:
            st["day"], st["day_start_equity"] = day, eq
        if time.monotonic() - self._last_snapshot >= self.s.snapshot_seconds:
            self._last_snapshot = time.monotonic()
            with self.db.session() as s:
                s.add(EquitySnapshot(ts=now, equity=eq, cash=acct["cash"]))

    def _complete(self, now: datetime):
        self.state.update(status="completed", flatten=True, halt_reason="five-day experiment finished")
        self.broker.mark_and_check(now, flatten=True)
        self.db.incident("info", "control", "experiment clock finished: trading stopped, final report generated")
        try:
            from .report import save_final
            save_final(self)
        except Exception as e:
            self.db.incident("error", "report", f"final report failed: {type(e).__name__}: {e}")

    # --- agents -----------------------------------------------------------------------
    def run_agent(self, agent):
        agent._next = time.monotonic() + agent.interval
        prev = agent.status
        agent.status = "running"
        try:
            activity, sigs = agent.run(self)
            agent.activity = activity
            if agent.status == "running":
                agent.status = "ok"
            if prev == "error":
                self.db.incident("info", "supervisor", f"agent '{agent.id}' recovered", recovered=True)
            if sigs:
                with self.db.session() as s:
                    for g in sigs:
                        s.add(Signal(ts=self.now(), agent=agent.id, instrument=g["instrument"],
                                     direction={1: "long", -1: "short"}.get(g["direction"], "neutral"),
                                     confidence=g["confidence"], summary=g["summary"],
                                     data={k: (None if v is None else float(v) if isinstance(v, (int, float, np.floating)) else str(v))
                                           for k, v in g["data"].items()}))
        except Exception as e:
            agent.status = "error"
            agent.errors += 1
            agent.last_error = f"{type(e).__name__}: {e}"[:300]
            agent._next = time.monotonic() + min(agent.interval, 120)     # retry soon ("restart")
            self.incident("error", agent.id, f"agent failed, will retry: {agent.last_error}")
        agent.last_run = self.now()

    MEMORY_MIN_SIGNALS = 30

    def agent_memory(self, horizon_hours: float = 2.0, lookback_hours: float = 72.0) -> dict:
        """What actually happened after each agent's past signals: for every distinct signal
        (one per agent / instrument / direction / hour) the price move over the next
        `horizon_hours`, in the signal's direction, before and after round-trip costs.
        Uses candles already in the cache; an agent is 'proven' only with enough signals
        and a positive average result after costs."""
        since = self.now() - timedelta(hours=lookback_hours)
        with self.db.session() as s:
            rows = list(s.scalars(select(Signal).where(Signal.ts >= since, Signal.direction.in_(("long", "short")))
                                  .order_by(Signal.ts)))
        seen, stats = set(), {}
        steps = int(horizon_hours * 4)
        for r in rows:
            inst = BY_SYMBOL.get(r.instrument)
            key = (r.agent, r.instrument, r.direction, r.ts.strftime("%Y%m%d%H"))
            if inst is None or key in seen:
                continue
            seen.add(key)
            df = self.hub.cached_candles(inst, "15m")
            if df is None or len(df) < steps + 2:
                continue
            i = int(df.index.searchsorted(np.datetime64(r.ts.replace(tzinfo=None)))) if df.index.tz is None \
                else int(df.index.searchsorted(r.ts))
            if i + steps >= len(df):
                continue                      # outcome not known yet
            c = df["close"].to_numpy(float)
            gross = (c[i + steps] / c[i] - 1) * (1 if r.direction == "long" else -1)
            net = gross - 2 * self.s.cost_per_side(inst.asset_class, inst.quote_ccy)
            a = stats.setdefault(r.agent, {"n": 0, "hits": 0, "gross": 0.0, "net": 0.0})
            a["n"] += 1; a["hits"] += gross > 0; a["gross"] += gross; a["net"] += net
        out = {}
        for agent, a in stats.items():
            n = a["n"]
            out[agent] = {"signals": int(n), "hit_rate": float(a["hits"] / n),
                          "avg_gross_pct": float(a["gross"] / n * 100), "avg_net_pct": float(a["net"] / n * 100),
                          "proven": bool(n >= self.MEMORY_MIN_SIGNALS and a["net"] > 0)}
        self.agent_scores = out
        return out

    def consensus(self, symbol: str, proven_only: bool = False) -> float:
        """Signed sum of each analysis agent's latest signal (last 30 minutes). With
        `proven_only`, agents whose remembered signals lost money after costs count for zero."""
        since = self.now() - timedelta(minutes=30)
        with self.db.session() as s:
            rows = list(s.scalars(select(Signal).where(Signal.instrument == symbol, Signal.ts >= since)
                                  .order_by(Signal.ts.desc())))
        latest = {}
        for r in rows:
            latest.setdefault(r.agent, r)
        if proven_only:
            scores = getattr(self, "agent_scores", {})
            seed = set(self.s.consensus_seed_agents)

            def trusted(a: str) -> bool:
                sc = scores.get(a, {})
                return bool(sc.get("proven")) or (a in seed and sc.get("signals", 0) < self.MEMORY_MIN_SIGNALS)
            latest = {a: r for a, r in latest.items() if trusted(a)}
        return sum({"long": 1, "short": -1}.get(r.direction, 0) * r.confidence for r in latest.values())

    # --- strategy pipeline ------------------------------------------------------------
    def deploy(self, run_id: int):
        """Called when a lab run completes: PASS configurations enter the FORWARD test."""
        cands = self.lab.candidates(run_id)
        now, added, keep = self.now(), 0, set()
        top = max((c.score for c in cands), default=0.0)

        def conviction(c) -> float:
            if not self.s.size_by_conviction or top <= 0:
                return 1.0
            return float(max(self.s.conviction_floor, min(1.0, c.score / top)))
        with self.db.session() as s:
            active = list(s.scalars(select(Strategy).where(Strategy.stage != "retired")))
            index = {(a.family, str(sorted(a.params.items())), a.instrument, a.timeframe): a for a in active}
            for c in cands:
                key = (c.family, str(sorted(c.params.items())), c.instrument, c.timeframe)
                keep.add(key)
                oos = [c.segments[k]["avg"] for k in ("val", "test") if c.segments[k]["avg"] is not None]
                expected = float(np.mean(oos)) if oos else 0.0
                if key in index:
                    index[key].experiment_id, index[key].expected_trade_pct = c.id, expected
                    if self.s.size_by_conviction:
                        index[key].weight = conviction(c)
                    continue
                s.add(Strategy(experiment_id=c.id, family=c.family, params=c.params, instrument=c.instrument,
                               timeframe=c.timeframe, stage="forward", weight=conviction(c), expected_trade_pct=expected,
                               note="validated in the lab; forward test on live prices", created_at=now, updated_at=now))
                added += 1
            for key, a in index.items():
                if key in keep:
                    continue
                verdict = self.lab.verdict(run_id, a.family, a.params, a.instrument, a.timeframe)
                if verdict is not None and verdict != "PASS":      # re-tested on fresh data and failed
                    a.stage, a.updated_at = "retired", now
                    a.note = f"retired: re-validation on fresh data gave {verdict}"
        self.db.incident("info", "optimizer", f"research run {run_id}: {len(cands)} validated candidates, {added} new in forward test")
        picks = self.lab.exploration_picks(run_id)
        if picks:
            with self.db.session() as s:
                for old in s.scalars(select(Strategy).where(Strategy.stage == "explore")):
                    old.stage, old.note, old.updated_at = "retired", "exploration slot replaced by a newer research run", now
                for c in picks:
                    oos = [c.segments[k]["avg"] for k in ("val", "test") if c.segments[k]["avg"] is not None]
                    s.add(Strategy(experiment_id=c.id, family=c.family, params=c.params, instrument=c.instrument,
                                   timeframe=c.timeframe, stage="explore", weight=self.s.explore_weight,
                                   expected_trade_pct=float(np.mean(oos)) if oos else 0.0,
                                   note=f"EXPLORATION: not validated (lab verdict {c.evaluation}); small size, loss budget applies",
                                   created_at=now, updated_at=now))
            self.db.incident("warning", "optimizer", f"exploration: {len(picks)} unvalidated high-frequency strategies trade with small size (owner's setting)")

    def _active_configs(self) -> list[tuple]:
        with self.db.session() as s:
            return [(a.family, a.params, a.instrument, a.timeframe)
                    for a in s.scalars(select(Strategy).where(Strategy.stage != "retired"))]

    def book_depth(self, inst, side: int) -> float | None:
        """Resting orders on the side a market order would hit, or None when no book is available."""
        try:
            ob = self.hub.order_book(inst)
        except Exception:
            return None
        if not ob or "ask_depth" not in ob:
            return None
        return float(ob["ask_depth"] if side == 1 else ob["bid_depth"])

    def kickstart(self, now: datetime, count: int = 3, timeframe: str = "15m", stop_mult: float = 2.0,
                  rr: float = 1.5, hours: float = 6.0, weight: float | None = None,
                  min_abs: float = 0.0, skip: set | None = None, proven_only: bool = False) -> list[str]:
        """Owner-requested immediate entries: small exploratory positions on the instruments
        where the analysis agents currently agree most, in the direction they indicate.
        These are NOT lab-validated trades; they go through the Risk Manager, carry a stop,
        a target and a time limit, and count against the exploration loss budget."""
        ranked = []
        for inst in (i for i in BY_SYMBOL.values() if i.tradable and i.asset_class in self.s.explore_classes):
            if inst.symbol in (skip or ()):
                continue
            c = self.consensus(inst.symbol, proven_only=proven_only)
            if abs(c) > min_abs and self.hub.is_fresh(inst.symbol, now) and is_market_open(inst, now):
                ranked.append((abs(c), c, inst))
        opened = []
        for _, c, inst in sorted(ranked, key=lambda x: -x[0]):
            if len(opened) >= count:
                break
            df = self.hub.candles(inst, timeframe, bars=300)
            if len(df) < 60:
                continue
            d = Data(df)
            atr = float(d.ind("atr", 14)[-1])
            price = self.hub.quote(inst.symbol).price
            if not np.isfinite(atr) or atr <= 0:
                continue
            side, dist = (1 if c > 0 else -1), stop_mult * atr
            name = "explore:kickstart/agents"
            w = self.s.explore_weight if weight is None else max(0.0, min(float(weight), 1.0))
            verdict = self.risk.evaluate(Proposal(
                inst=inst, side=side, strategy_id=None, strategy_name=name, book="live",
                stop_dist_pct=dist / price, weight=w, expected_trade_pct=0.0,
                bar_turnover=float(d.v[-1] * d.c[-1]) if d.has_volume else None,
                book_depth=self.book_depth(inst, side),
                consensus=c, exploratory=True), self.state, now)
            if not verdict.approved:
                continue
            try:
                pos = self.broker.open(inst, side, verdict.notional_eur, "live", strategy_name=name,
                                       stop_price=price - side * dist, take_profit=price + side * rr * dist,
                                       expires_at=now + timedelta(hours=hours), now=now)
            except BrokerError as e:
                self.incident("warning", "execution", f"kick-start {inst.symbol}: {e}")
                continue
            opened.append(f"{'long' if side == 1 else 'short'} {inst.symbol} €{pos.entry_notional_eur:.2f}")
            self.db.incident("warning", "execution",
                             f"opened {'long' if side == 1 else 'short'} {inst.symbol} €{pos.entry_notional_eur:.2f} @ {pos.entry_price:.6g} "
                             f"(kick-start on owner's request, agent consensus {c:+.2f}; not a validated strategy)")
        return opened

    CONSENSUS_NAME = "explore:kickstart/agents"

    def consensus_record(self) -> dict:
        """Live track record of the agent-consensus method: net result, peak and give-back."""
        with self.db.session() as s:
            closed = list(s.scalars(select(Position).where(
                Position.book == "live", Position.status == "closed",
                Position.strategy_name == self.CONSENSUS_NAME).order_by(Position.closed_at)))
        cum = peak = 0.0
        for p in closed:
            cum += p.realized_pnl_eur
            peak = max(peak, cum)
        return {"trades": len(closed), "net_eur": cum, "peak_eur": peak, "giveback_eur": peak - cum,
                "wins": sum(1 for p in closed if p.realized_pnl_eur > 0),
                "recent": {p.instrument for p in closed if (self.now() - p.closed_at).total_seconds() < 7200}}

    def consensus_trader(self, now: datetime):
        """'Keep doing what works, stop when it stops working': trade strong agent consensus
        while the method's own live results hold; halt it after the configured give-back."""
        st = self.state
        if not self.s.consensus_trading or st.get("consensus_halted") or st["status"] != "running":
            return
        last = st.get("consensus_ts")
        if last and (now - datetime.fromisoformat(last)).total_seconds() < 900:
            return                                   # look for a new entry every 15 minutes
        st["consensus_ts"] = now.isoformat()
        rec = self.consensus_record()
        if rec["giveback_eur"] >= self.s.consensus_stop_drawdown_eur:
            st["consensus_halted"] = True
            self.db.incident("warning", "performance",
                             f"agent-consensus trading stopped: it gave back €{rec['giveback_eur']:.2f} from its peak "
                             f"(net €{rec['net_eur']:+.2f} over {rec['trades']} trades)")
            return
        held = {p.instrument for p in self.broker.open_positions("live")}
        mine = sum(1 for p in self.broker.open_positions("live") if p.strategy_name == self.CONSENSUS_NAME)
        slots = self.s.consensus_max_positions - mine
        if slots <= 0 or self.broker.buying_power() < 5 * self.s.min_notional_eur:
            return
        self.kickstart(now, count=slots, timeframe="1h", stop_mult=1.5, rr=2.0, hours=self.s.consensus_hours,
                       weight=1.0, min_abs=self.s.consensus_threshold, skip=held | rec["recent"],
                       proven_only=True)       # only agents whose past signals made money count

    def evaluate_strategies(self, now: datetime):
        with self.db.session() as s:
            strategies = list(s.scalars(select(Strategy).where(Strategy.stage.in_(("forward", "live", "explore")))))
        for st in strategies:
            try:
                inst = BY_SYMBOL[st.instrument]
                if is_market_open(inst, now) and self.hub.is_fresh(inst.symbol, now):
                    self.hub.candles(inst, st.timeframe, bars=600)      # network, outside the lock
                    if inst.benchmark:
                        self.hub.candles(BY_SYMBOL[inst.benchmark], st.timeframe, bars=600)
                with self._lock:
                    if self.state["status"] != "running":
                        return                                          # paused/stopped meanwhile
                    self._evaluate_one(st, now)
            except BrokerError as e:
                self.incident("warning", "execution", f"{st.instrument}: {e}")
            except Exception as e:
                self.incident("error", "engine", f"strategy {st.id} ({st.family} {st.instrument}): {type(e).__name__}: {e}")

    def _evaluate_one(self, st: Strategy, now: datetime):
        inst = BY_SYMBOL[st.instrument]
        if not is_market_open(inst, now) or not self.hub.is_fresh(inst.symbol, now):
            return
        df = self.hub.candles(inst, st.timeframe, bars=600)
        if len(df) < 250:
            return
        bar_ts = df.index[-1].to_pydatetime()
        if st.last_bar_ts is not None and bar_ts <= st.last_bar_ts:
            return                                   # this completed bar was already acted on
        with self.db.session() as s:
            s.get(Strategy, st.id).last_bar_ts = bar_ts
        tf = TF_SECONDS[st.timeframe]
        if (now - bar_ts).total_seconds() > 2.5 * tf:
            return                                   # the latest bar is old (gap in data): do not act on it
        bench = None
        if inst.benchmark:
            bdf = self.hub.candles(BY_SYMBOL[inst.benchmark], st.timeframe, bars=600)
            bench = bdf["close"] if len(bdf) else None
        d = Data(df, bench)
        if st.family in ("relative_strength", "pairs_ratio") and d.bench is None:
            return
        le, se, lx, sx = strategy_signals(st.family, d, st.params)
        book = "live" if st.stage in ("live", "explore") else "shadow"
        exploring = st.stage == "explore"
        with self.db.session() as s:
            pos = s.scalar(select(Position).where(Position.strategy_id == st.id, Position.status == "open",
                                                  Position.book == book))
        if pos is not None:
            if (pos.side == 1 and lx[-1]) or (pos.side == -1 and sx[-1]):
                closed = self.broker.close(pos.id, "signal", now)
                if book == "live":
                    self.db.incident("info", "execution", f"closed {pos.instrument} (signal): net €{closed.realized_pnl_eur:+.2f}")
            return
        if le[-1] == se[-1]:
            return
        if exploring and any(x.instrument == inst.symbol for x in self.broker.open_positions("live")):
            return                                   # one position per instrument: skip quietly
        side = 1 if le[-1] else -1
        atr = float(d.ind("atr", 14)[-1])
        price = self.hub.quote(inst.symbol).price
        if not np.isfinite(atr) or atr <= 0:
            return
        p = st.params
        dist = p["stop_atr"] * atr
        if exploring:
            # very short bars move less than a round trip costs; a stop inside the cost would be
            # hit by noise, so exploratory trades get a stop of at least 1.5x the round-trip cost
            dist = max(dist, 1.5 * 2 * self.s.cost_per_side(inst.asset_class, inst.quote_ccy) * price)
        name = f"{'explore:' if exploring else ''}{st.family}/{st.timeframe}#{st.id}"
        verdict = self.risk.evaluate(Proposal(
            inst=inst, side=side, strategy_id=st.id, strategy_name=name, book=book,
            stop_dist_pct=dist / price, weight=st.weight, expected_trade_pct=st.expected_trade_pct,
            bar_turnover=float(d.v[-1] * d.c[-1]) if d.has_volume else None,
                book_depth=self.book_depth(inst, side),
            consensus=self.consensus(inst.symbol), exploratory=exploring), self.state, now)
        if not verdict.approved:
            return
        pos = self.broker.open(
            inst, side, verdict.notional_eur, book, strategy_id=st.id, strategy_name=name,
            stop_price=price - side * dist, take_profit=(price + side * p["rr"] * dist) if p["rr"] > 0 else None,
            trail_dist=dist if p["trail"] else None, expires_at=now + timedelta(seconds=p["max_hold"] * tf), now=now)
        if book == "live":
            self.db.incident("info", "execution",
                             f"opened {'long' if side == 1 else 'short'} {inst.symbol} €{pos.entry_notional_eur:.2f} @ {pos.entry_price:.6g} ({name})")

    # --- views ------------------------------------------------------------------------
    def state_view(self) -> dict:
        st, now = self.state, self.now()
        acct = self.broker.account()
        total = self.s.duration_days * 86400
        elapsed = 0.0
        if st["started_at"]:
            elapsed = min(total, max(0.0, (now - datetime.fromisoformat(st["started_at"])).total_seconds()))
        eq = acct["equity"]
        day0 = st["day_start_equity"]
        acct.update(total_return_pct=(eq / acct["initial_capital"] - 1) * 100,
                    daily_return_pct=(eq / day0 - 1) * 100 if day0 else 0.0,
                    max_drawdown_pct=st["max_drawdown"] * 100)
        with self.db.session() as s:
            closed = list(s.scalars(select(Position).where(Position.book == "live", Position.status == "closed")))
            n_open = s.scalar(select(func.count()).select_from(Position).where(Position.book == "live", Position.status == "open"))
        pnl = [p.realized_pnl_eur for p in closed]
        wins = [x for x in pnl if x > 0]
        losses = [x for x in pnl if x <= 0]
        lab = self.lab.status()
        lab["running"] = self.lab.is_running()
        lab["total_all_runs"] = self.lab.total()
        return {
            "server_time": now.isoformat(),
            "experiment": {"status": st["status"], "mode": self.s.trading_mode, "started_at": st["started_at"],
                           "ends_at": st["ends_at"], "duration_days": self.s.duration_days,
                           "elapsed_seconds": elapsed, "remaining_seconds": total - elapsed,
                           "halt_reason": st["halt_reason"]},
            "portfolio": acct,
            "trading": {"open_positions": n_open, "closed_trades": len(pnl), "wins": len(wins), "losses": len(losses),
                        "win_rate": len(wins) / len(pnl) if pnl else None,
                        "profit_factor": sum(wins) / -sum(losses) if losses and sum(losses) < 0 else None,
                        "avg_duration_minutes": float(np.mean([(p.closed_at - p.opened_at).total_seconds() / 60 for p in closed])) if closed else None,
                        "expectancy": float(np.mean(pnl)) if pnl else None},
            "lab": lab,
            "consensus": ({k: v for k, v in self.consensus_record().items() if k != "recent"}
                          | {"enabled": self.s.consensus_trading, "halted": bool(st.get("consensus_halted")),
                             "stop_giveback_eur": self.s.consensus_stop_drawdown_eur}),
            "agent_memory": self.agent_scores,
            "scalper": self.scalper.record(now),
            "objectives": {"return_pct": self.s.objective_return_pct,
                           "trade_eur_min": self.s.objective_trade_eur_min,
                           "trade_eur_max": self.s.objective_trade_eur_max,
                           "avg_win_eur": float(np.mean(wins)) if wins else None,
                           "avg_loss_eur": float(np.mean(losses)) if losses else None,
                           "wins_in_range": sum(1 for x in wins if x >= self.s.objective_trade_eur_min),
                           "remaining_eur": acct["initial_capital"] * (1 + self.s.objective_return_pct / 100) - eq},
        }
