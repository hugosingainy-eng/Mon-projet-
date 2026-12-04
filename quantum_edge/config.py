"""Configuration. Every value can be overridden in `config.json` (see config.example.json)
or with an environment variable `QE_<UPPERCASE_NAME>` (JSON-encoded for non-strings)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field, fields
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# The only trading mode this software supports. There is no live mode to switch to.
PAPER_MODE = "paper"


MAX_SIMULATED_LEVERAGE = 3.0


class SecurityError(RuntimeError):
    """Raised when the paper-only guarantees would be violated."""


@dataclass
class Settings:
    # --- experiment -------------------------------------------------------------------
    trading_mode: str = PAPER_MODE
    initial_capital: float = 1000.0
    base_currency: str = "EUR"
    duration_days: float = 5.0
    db_path: str = str(ROOT / "data" / "quantum_edge.db")
    host: str = "127.0.0.1"
    port: int = 8000

    # --- owner's objectives: shown on the dashboard and tracked, never used to force trades ----
    objective_return_pct: float = 0.0          # target total return of the experiment, in percent (0 = none)
    objective_trade_eur_min: float = 0.0       # target net gain per winning trade, EUR
    objective_trade_eur_max: float = 0.0

    # --- loop timing (seconds) --------------------------------------------------------
    cycle_seconds: float = 60.0
    crypto_quote_seconds: float = 60.0
    yahoo_quote_seconds: float = 120.0
    agent_seconds: float = 300.0
    news_seconds: float = 1800.0
    elite_seconds: float = 86400.0
    snapshot_seconds: float = 60.0
    relab_hours: float = 24.0

    # --- data -------------------------------------------------------------------------
    crypto_exchanges: list = field(default_factory=lambda: ["binance", "kraken", "okx"])          # live quotes
    crypto_history_exchanges: list = field(default_factory=lambda: ["binance", "bitstamp", "kraken", "okx"])
    max_quote_age: dict = field(default_factory=lambda: {
        "crypto": 180, "equity": 1200, "etf": 1200, "forex": 600, "index": 1200, "commodity": 1200})
    sec_user_agent: str = ""  # SEC EDGAR requires a contact User-Agent; empty = Elite filings disabled

    # --- cost model (basis points, per side) -----------------------------------------
    fee_bps: dict = field(default_factory=lambda: {
        "crypto": 10.0, "equity": 5.0, "etf": 5.0, "forex": 0.5, "index": 2.0, "commodity": 2.0})
    slippage_bps: dict = field(default_factory=lambda: {
        "crypto": 5.0, "equity": 3.0, "etf": 3.0, "forex": 1.0, "index": 3.0, "commodity": 3.0})
    # used only when the provider gives no real bid/ask
    half_spread_bps: dict = field(default_factory=lambda: {
        "crypto": 2.0, "equity": 2.0, "etf": 2.0, "forex": 1.0, "index": 2.0, "commodity": 3.0})
    fx_cost_bps: float = 5.0            # charged on each conversion EUR <-> quote currency
    # Stable-coin quoted crypto (e.g. SOL/USDT): the account keeps its trading balance in the
    # stable coin between trades, so each side carries only this small conversion allowance.
    stable_quote_ccys: list = field(default_factory=lambda: ["USDT"])
    stable_fx_cost_bps: float = 1.0
    # venue preferred for a quote currency (most of the liquidity of USDT pairs is on OKX)
    crypto_prefer_exchange: dict = field(default_factory=lambda: {"USDT": "okx"})
    short_borrow_bps_per_day: float = 3.0

    # --- risk limits ("aggressive, no leverage") --------------------------------------
    # Simulated leverage (OFF by default): with allow_leverage, max_exposure_pct may go up to 3.0.
    # Borrowed cash pays interest; if equity falls below liquidation_margin x exposure every
    # position is force-closed (margin call) and trading halts.
    allow_leverage: bool = False
    financing_bps_per_day: float = 3.0
    liquidation_margin: float = 0.22
    # Quick profit-taking (OFF by default): close a position as soon as its gain, net of the
    # round-trip cost, reaches quick_profit_pct of its size; and once the price has moved
    # breakeven_trigger_pct in favour, raise the stop so the trade can no longer lose.
    quick_profit_pct: float = 0.0
    breakeven_trigger_pct: float = 0.0
    # Loss cap (OFF by default): close a position as soon as the price has moved this far
    # against it, even if its own stop is further away.
    max_position_loss_pct: float = 0.0
    allow_short: bool = True
    allow_fractional: bool = True
    max_position_pct: float = 0.25
    max_exposure_pct: float = 1.0
    max_positions: int = 8
    max_class_exposure_pct: float = 0.6   # correlated-exposure proxy: same asset class + direction
    risk_per_trade_pct: float = 0.02
    max_daily_loss_pct: float = 0.06
    max_drawdown_pct: float = 0.20
    max_spread_bps: float = 30.0
    min_bar_turnover_eur: float = 500.0     # floor: below this the market is too thin to trade at all
    max_book_participation: float = 0.25    # ... or of the resting orders on the side it hits, when the book is known
    max_bar_participation: float = 0.10     # an order may be at most this share of the last bar's turnover
    min_notional_eur: float = 20.0
    agent_veto_threshold: float = 1.2

    # --- strategy lab -----------------------------------------------------------------
    lab_target: int = 10000
    lab_timeframes: list = field(default_factory=lambda: ["5m", "15m", "1h"])
    # a five-day experiment needs strategies that actually trade: minimum average number of
    # trades per calendar day (over the whole backtest) for a configuration to be deployed
    lab_min_trades_per_day: float = 1.0
    # size by conviction: a validated strategy's position cap is scaled by its robustness score
    # relative to the best one deployed (never below conviction_floor of the cap)
    size_by_conviction: bool = False
    conviction_floor: float = 0.33
    lab_min_win_rate: float = 0.0   # only deploy configurations that won at least this share of their tested trades
    lab_min_rr: float = 0.0     # only deploy configurations whose target is at least this multiple of the stop
    lab_crypto_bars: int = 12000
    lab_min_bars: int = 600
    lab_seed: int = 42
    lab_train: float = 0.6
    lab_val: float = 0.2
    lab_min_trades_train: int = 30
    lab_min_trades_oos: int = 8
    lab_deploy_top: int = 12
    lab_deploy_per_instrument: int = 2

    # --- forward test / adaptive learning ---------------------------------------------
    forward_min_trades: int = 2
    forward_min_hours: float = 6.0
    forward_max_trades: int = 6
    shadow_notional_eur: float = 100.0
    retire_min_trades: int = 4
    retire_loss_pct_of_equity: float = 0.02

    # --- exploration (OFF by default) -------------------------------------------------
    # When explore_count > 0 the most active configurations of the latest research run are
    # traded with small positions EVEN THOUGH they did not pass validation. This exists only
    # because the owner asked to see the bot trade; expected result is a slow loss to costs.
    explore_count: int = 0
    explore_per_instrument: int = 1
    explore_classes: list = field(default_factory=lambda: ["crypto"])
    explore_min_trades_per_day: float = 2.0
    explore_weight: float = 0.2            # x max_position_pct -> 5% of equity per position
    explore_loss_budget_eur: float = 50.0  # all exploration stops once it has lost this much

    # --- agent-consensus trading (OFF by default) --------------------------------------
    # Opens positions where the analysis agents clearly agree. It is not lab-validated: it is
    # kept only while its own live results hold up, and stops itself after a set give-back.
    consensus_trading: bool = False
    consensus_threshold: float = 1.2        # minimum |signed sum of agent confidences|
    consensus_max_positions: int = 2
    consensus_hours: float = 4.0
    consensus_stop_drawdown_eur: float = 40.0   # stop the method once it has given back this much from its peak
    # Agents trusted from the start of a run on the strength of an EARLIER run's record. Each
    # counts only until it has enough scored signals of its own in this run; from then on its
    # own record decides, exactly as for every other agent.
    consensus_seed_agents: list = field(default_factory=list)

    # --- short-term trading / scalper (OFF by default) ----------------------------------
    # Many quick positions on 5-minute bars, on the owner's explicit request. Back-tests found
    # no profitable variant: expect a loss of about the trading costs (see scalper.py).
    scalp_enabled: bool = False
    scalp_classes: list = field(default_factory=lambda: ["crypto"])
    scalp_trades_per_day: int = 60          # pace aimed at; thresholds loosen when behind
    scalp_max_trades_per_day: int = 100
    scalp_max_positions: int = 8
    scalp_tp_pct: float = 0.016             # target, as a price move
    scalp_sl_pct: float = 0.008             # stop, as a price move
    scalp_hold_minutes: float = 180.0       # time limit
    scalp_weight_best: float = 1.0          # x max_position_pct when the set-up tested positive on recent bars
    scalp_weight: float = 0.5               # x max_position_pct otherwise
    scalp_cooldown_minutes: float = 30.0    # no re-entry on an instrument just traded
    scalp_refresh_per_cycle: int = 8        # crypto candle refreshes per engine cycle

    def cost_per_side(self, asset_class: str, quote_ccy: str) -> float:
        """Fractional one-way cost used by the backtester (fee + slippage + half spread + FX)."""
        bps = (self.fee_bps[asset_class] + self.slippage_bps[asset_class]
               + self.half_spread_bps[asset_class])
        return bps / 1e4 + self.fx_cost_rate(asset_class, quote_ccy)

    def fx_cost_rate(self, asset_class: str, quote_ccy: str) -> float:
        """Fractional conversion cost per side between the account currency and the quote currency."""
        if quote_ccy == self.base_currency or asset_class == "forex":
            return 0.0
        if quote_ccy in self.stable_quote_ccys:
            return self.stable_fx_cost_bps / 1e4
        return self.fx_cost_bps / 1e4


def load_settings(path: str | None = None) -> Settings:
    s = Settings()
    cfg_path = Path(path or os.environ.get("QE_CONFIG", ROOT / "config.json"))
    data = {}
    if cfg_path.exists():
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
    for f in fields(Settings):
        env = os.environ.get("QE_" + f.name.upper())
        if env is not None:
            try:
                data[f.name] = json.loads(env)
            except json.JSONDecodeError:
                data[f.name] = env
        if f.name in data:
            cur = getattr(s, f.name)
            val = data[f.name]
            if isinstance(cur, dict) and isinstance(val, dict):
                cur.update(val)
            else:
                setattr(s, f.name, type(cur)(val) if isinstance(cur, (int, float)) and not isinstance(cur, bool) else val)
    validate_paper_only(s)
    return s


def validate_paper_only(s: Settings) -> None:
    """Startup validation: refuse to run in anything but paper mode, with no leverage and
    with no broker credentials present in the environment."""
    if s.trading_mode != PAPER_MODE:
        raise SecurityError(f"trading_mode={s.trading_mode!r} is not supported: paper trading only")
    if s.max_exposure_pct > 1.0 and not s.allow_leverage:
        raise SecurityError("max_exposure_pct > 1.0 would be leverage, which is disabled (allow_leverage is false)")
    if s.max_exposure_pct > MAX_SIMULATED_LEVERAGE:
        raise SecurityError(f"simulated leverage is capped at {MAX_SIMULATED_LEVERAGE:g}x")
    for key in os.environ:
        k = key.upper()
        if k.startswith("QE_") and any(t in k for t in ("API_KEY", "APIKEY", "SECRET", "PASSWORD")):
            raise SecurityError(f"credential-like variable {key} found; this app never uses broker credentials")
