import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  CloudUpload,
  CreditCard,
  Eye,
  EyeOff,
  Home,
  Landmark,
  LayoutGrid,
  ListOrdered,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  TrendingUp,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { computeWealthSnapshot } from '../../domain/wealth';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
} from '../../types/models';
import { PillBadge, TabularAmount, ValoraLogo, ValoraWordmark } from '../ui';

export type SidebarNavTab = 'home' | 'ledger' | 'portfolio' | 'snapshots' | 'insights' | 'vault';
export type SidebarThemeMode = 'light' | 'dark' | 'system';
export type SidebarSyncPillState =
  | 'synced'
  | 'offline'
  | 'syncing'
  | 'reconnect'
  | 'conflict'
  | 'unlinked';

const SIDEBAR_COLLAPSED_KEY = 'valora_sidebar_collapsed_v1';

function readCollapsedState(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export interface AppSidebarProps {
  activeTab: SidebarNavTab;
  onSelectTab: (tab: SidebarNavTab) => void;
  onPrefetchTab?: (tab: SidebarNavTab) => void;
  onAddTransaction: () => void;
  onAddAccount?: () => void;
  onAddHolding?: () => void;
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  currency?: string;
  privacyMask: boolean;
  onTogglePrivacyMask: () => void;
  theme: SidebarThemeMode;
  onCycleTheme: () => void;
  syncState: SidebarSyncPillState;
  dirtyCount?: number;
  lastSyncedAtMs?: number | null;
  onSyncPillClick?: () => void;
  storageBackend?: string | null;
  children?: React.ReactNode;
}

const NAV_ITEMS: ReadonlyArray<{
  id: SidebarNavTab;
  label: string;
  mobileLabel: string;
  icon: React.ReactNode;
}> = [
  { id: 'home', label: 'Dashboard', mobileLabel: 'Home', icon: <Home className="w-4 h-4 shrink-0" /> },
  { id: 'ledger', label: 'Transactions', mobileLabel: 'Txns', icon: <ListOrdered className="w-4 h-4 shrink-0" /> },
  { id: 'portfolio', label: 'Portfolio', mobileLabel: 'Portfolio', icon: <TrendingUp className="w-4 h-4 shrink-0" /> },
  { id: 'snapshots', label: 'Snapshots', mobileLabel: 'Snaps', icon: <LayoutGrid className="w-4 h-4 shrink-0" /> },
  { id: 'insights', label: 'Analytics', mobileLabel: 'Stats', icon: <BarChart3 className="w-4 h-4 shrink-0" /> },
  { id: 'vault', label: 'Vault', mobileLabel: 'Vault', icon: <Shield className="w-4 h-4 shrink-0" /> },
];

const SidebarSyncPill: React.FC<{
  state: SidebarSyncPillState;
  dirtyCount?: number;
  lastSyncedAtMs?: number | null;
  compact?: boolean;
  onClick?: () => void;
}> = ({ state, dirtyCount = 0, lastSyncedAtMs = null, compact = false, onClick }) => {
  const renderCompactIcon = (
    icon: React.ReactNode,
    toneClass: string,
    label: string,
    clickable = true,
  ) =>
    clickable ? (
      <button
        type="button"
        onClick={onClick}
        className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${toneClass}`}
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        {icon}
      </button>
    ) : (
      <span
        className={`w-8 h-8 rounded-full inline-flex items-center justify-center ${toneClass}`}
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        {icon}
      </span>
    );

  if (state === 'offline') {
    const label = 'Offline — changes are saved locally';
    if (compact) {
      return renderCompactIcon(
        <WifiOff className="w-3.5 h-3.5" />,
        'bg-amber-pastel/15 text-[#9E6816] dark:bg-amber-pastel/20 dark:text-[#F5C77E]',
        label,
      );
    }
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        <PillBadge variant="amber" icon={<WifiOff className="w-3 h-3" />}>
          {`Offline${dirtyCount > 0 ? ' · unsaved' : ''}`}
        </PillBadge>
      </button>
    );
  }
  if (state === 'syncing') {
    const label = 'Syncing with Google Drive';
    if (compact) {
      return renderCompactIcon(
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />,
        'bg-lavender/15 text-[#3D6582] dark:bg-lavender/20 dark:text-[#98BDD8]',
        label,
        false,
      );
    }
    return (
      <PillBadge
        variant="lavender"
        icon={<RefreshCw className="w-3 h-3 animate-spin" />}
        data-testid="sync-status-pill"
        aria-label={label}
      >
        Syncing…
      </PillBadge>
    );
  }
  if (state === 'conflict') {
    const label = 'Resolve sync conflicts';
    if (compact) {
      return renderCompactIcon(
        <AlertTriangle className="w-3.5 h-3.5" />,
        'bg-coral/14 text-[#B84545] dark:bg-coral/18 dark:text-[#F49A9A]',
        label,
      );
    }
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        <PillBadge variant="coral" icon={<AlertTriangle className="w-3 h-3" />}>
          Conflicts
        </PillBadge>
      </button>
    );
  }
  if (state === 'reconnect') {
    const label = 'Click to reconnect Google Drive';
    if (compact) {
      return renderCompactIcon(
        <CloudOff className="w-3.5 h-3.5" />,
        'bg-coral/14 text-[#B84545] dark:bg-coral/18 dark:text-[#F49A9A]',
        label,
      );
    }
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        <PillBadge variant="coral" icon={<CloudOff className="w-3 h-3" />}>
          Reconnect
        </PillBadge>
      </button>
    );
  }
  if (state === 'unlinked') {
    const label = 'Link Google Drive in Vault';
    if (compact) {
      return renderCompactIcon(
        <Cloud className="w-3.5 h-3.5" />,
        'bg-black/[0.05] text-ink-muted-light dark:bg-white/[0.08] dark:text-ink-muted-dark',
        label,
      );
    }
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
        aria-label={label}
        title={label}
      >
        <PillBadge variant="neutral" icon={<Cloud className="w-3 h-3" />}>
          Not linked
        </PillBadge>
      </button>
    );
  }
  const lastSyncLabel = lastSyncedAtMs
    ? `Last synced ${new Date(lastSyncedAtMs).toLocaleTimeString()}`
    : 'Synced';
  const titleText =
    dirtyCount > 0
      ? 'Pending changes (auto-syncs 30s after last edit) · Click to sync now'
      : `${lastSyncLabel} · Click to sync now`;
  if (compact) {
    return dirtyCount > 0
      ? renderCompactIcon(
          <CloudUpload className="w-3.5 h-3.5" />,
          'bg-amber-pastel/15 text-[#9E6816] dark:bg-amber-pastel/20 dark:text-[#F5C77E]',
          titleText,
        )
      : renderCompactIcon(
          <CheckCircle2 className="w-3.5 h-3.5" />,
          'bg-sage-mint/14 text-[#1E6144] dark:bg-sage-mint/18 dark:text-pine-text',
          titleText,
        );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={titleText}
      title={titleText}
      className="cursor-pointer"
      data-testid="sync-status-pill"
    >
      {dirtyCount > 0 ? (
        <PillBadge variant="amber" icon={<CloudUpload className="w-3 h-3" />}>
          Pending
        </PillBadge>
      ) : (
        <PillBadge variant="mint" icon={<CheckCircle2 className="w-3 h-3" />}>
          Synced
        </PillBadge>
      )}
    </button>
  );
};

export const AppSidebar: React.FC<AppSidebarProps> = ({
  activeTab,
  onSelectTab,
  onPrefetchTab,
  onAddTransaction,
  onAddAccount,
  onAddHolding,
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  currency = '€',
  privacyMask,
  onTogglePrivacyMask,
  theme,
  onCycleTheme,
  syncState,
  dirtyCount = 0,
  lastSyncedAtMs = null,
  onSyncPillClick,
  storageBackend: _storageBackend,
  children,
}) => {
  const handleSyncPillClick = onSyncPillClick ?? (() => onSelectTab('vault'));
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedState);
  const [mobileWealthOpen, setMobileWealthOpen] = useState(false);

  useEffect(() => {
    if (!mobileWealthOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileWealthOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileWealthOpen]);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    bank: true,
    portfolios: true,
    assets: false,
    liabilities: false,
  });
  const [showZeroGroups, setShowZeroGroups] = useState<Record<string, boolean>>({});

  const toggleZeroGroup = (key: string) => {
    setShowZeroGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const wealth = useMemo(() => {
    const now = new Date();
    const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return computeWealthSnapshot({
      accounts,
      holdings,
      accountSnapshots: accountSnapshots.filter(
        (s) => s.year_month <= currentYearMonth,
      ),
      holdingSnapshots: holdingSnapshots.filter(
        (s) => s.year_month <= currentYearMonth,
      ),
      activeAtYearMonth: currentYearMonth,
    });
  }, [accounts, holdings, accountSnapshots, holdingSnapshots]);

  const bankItems = useMemo(
    () =>
      wealth.accountItems.filter(
        (i) => i.bucket === 'Cash & Bank' || i.bucket === 'Savings',
      ),
    [wealth.accountItems],
  );

  const assetItems = useMemo(
    () =>
      wealth.accountItems.filter(
        (i) =>
          i.bucket === 'Real Estate' ||
          i.bucket === 'Vehicles' ||
          i.bucket === 'Ventures' ||
          i.bucket === 'Pension',
      ),
    [wealth.accountItems],
  );

  const liabilityItems = useMemo(
    () => wealth.accountItems.filter((i) => i.isLiability),
    [wealth.accountItems],
  );

  const holdingsByGroup = useMemo(() => {
    const map = new Map<string, typeof wealth.holdingItems>();
    for (const item of wealth.holdingItems) {
      const grp = item.holding.portfolio_group?.trim() || 'Core Portfolio';
      const list = map.get(grp) ?? [];
      list.push(item);
      map.set(grp, list);
    }
    return map;
  }, [wealth]);

  const ThemeIcon =
    theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;

  const renderAmount = (amount: number, opts?: { negative?: boolean; className?: string }) => {
    if (privacyMask) {
      return (
        <span
          className={[
            'tabular-nums font-medium text-xs',
            opts?.negative ? 'text-coral' : '',
            opts?.className ?? '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {opts?.negative ? `-${currency}••••` : `${currency}••••`}
        </span>
      );
    }
    return (
      <TabularAmount
        amount={opts?.negative ? -Math.abs(amount) : amount}
        currency={currency}
        decimals={0}
        className={[
          'text-xs',
          opts?.negative ? 'text-coral' : '',
          opts?.className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
      />
    );
  };

  const renderAccountRows = (
    groupKey: string,
    items: typeof bankItems,
    opts?: { negativeWhenPositive?: boolean },
  ) => {
    const activeItems = items.filter((item) => Math.abs(item.balance) >= 0.005);
    const zeroItems = items.filter((item) => Math.abs(item.balance) < 0.005);
    const showZero = Boolean(showZeroGroups[groupKey]);
    const visibleItems = showZero ? [...activeItems, ...zeroItems] : activeItems;

    return (
      <div className="pl-6 pr-2 py-0.5 space-y-1">
        {visibleItems.map((item) => {
          const isZero = Math.abs(item.balance) < 0.005;
          return (
            <div
              key={item.account.id}
              className={[
                'flex items-center justify-between text-[11px]',
                isZero
                  ? 'text-ink-muted-light/65 dark:text-ink-muted-dark/60'
                  : 'text-ink-muted-light dark:text-ink-muted-dark',
              ].join(' ')}
            >
              <span className="truncate pr-2">{item.account.name}</span>
              {renderAmount(item.balance, {
                negative: Boolean(opts?.negativeWhenPositive && item.balance > 0),
              })}
            </div>
          );
        })}
        {zeroItems.length > 0 ? (
          <button
            type="button"
            onClick={() => toggleZeroGroup(groupKey)}
            data-testid={`sidebar-zero-toggle-${groupKey}`}
            className="text-[10px] font-medium text-ink-muted-light/75 dark:text-ink-muted-dark/70 hover:text-ink-light dark:hover:text-ink-dark transition-colors pt-0.5 cursor-pointer"
          >
            {showZero
              ? 'Hide zero-balance'
              : `+${zeroItems.length} zero-balance`}
          </button>
        ) : null}
      </div>
    );
  };

  const renderWealthTree = (onActionComplete?: () => void) => (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center justify-between px-2 py-1">
        <span className="font-semibold text-ink-muted-light dark:text-ink-muted-dark lowercase">
          Net Worth
        </span>
        {renderAmount(wealth.totalNetWorth, {
          className: 'font-semibold text-ink-light dark:text-ink-dark',
        })}
      </div>

      {/* Bank & Cash */}
      <div>
        <div className="flex items-center justify-between px-2 py-1 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors">
          <button
            type="button"
            onClick={() => toggleGroup('bank')}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            {openGroups.bank ? (
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            )}
            <Landmark className="w-3.5 h-3.5 text-pine-text shrink-0" />
            <span className="truncate font-medium">Bank & Cash</span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {renderAmount(wealth.totalLiquidity)}
            {onAddAccount ? (
              <button
                type="button"
                onClick={() => {
                  onAddAccount();
                  onActionComplete?.();
                }}
                aria-label="Add bank or cash account"
                className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>
        {openGroups.bank && bankItems.length > 0
          ? renderAccountRows('bank', bankItems)
          : null}
      </div>

      {/* Portfolios */}
      <div>
        <div className="flex items-center justify-between px-2 py-1 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors">
          <button
            type="button"
            onClick={() => toggleGroup('portfolios')}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            {openGroups.portfolios ? (
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            )}
            <TrendingUp className="w-3.5 h-3.5 text-pine-text shrink-0" />
            <span className="truncate font-medium">Portfolios</span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {renderAmount(wealth.totalHoldings)}
            {onAddHolding ? (
              <button
                type="button"
                onClick={() => {
                  onAddHolding();
                  onActionComplete?.();
                }}
                aria-label="Add holding"
                className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>
        {openGroups.portfolios && wealth.byPortfolioGroup.length > 0 ? (
          <div className="pl-6 pr-2 py-0.5 space-y-1.5">
            {wealth.byPortfolioGroup.map((pg) => {
              const items = holdingsByGroup.get(pg.portfolioGroup) ?? [];
              return (
                <div key={pg.portfolioGroup} className="space-y-0.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-ink-light/85 dark:text-ink-dark/85">
                    <span className="truncate pr-2">{pg.portfolioGroup}</span>
                    {renderAmount(pg.value)}
                  </div>
                  {items.slice(0, 4).map((h) => (
                    <div
                      key={h.holding.id}
                      className="flex items-center justify-between text-[10px] pl-2 text-ink-muted-light dark:text-ink-muted-dark"
                    >
                      <span className="truncate pr-2">{h.holding.symbol}</span>
                      {renderAmount(h.value)}
                    </div>
                  ))}
                  {items.length > 4 ? (
                    <div className="text-[10px] pl-2 text-ink-muted-light/80 dark:text-ink-muted-dark/80 italic">
                      +{items.length - 4} more
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Other Assets */}
      <div>
        <div className="flex items-center justify-between px-2 py-1 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors">
          <button
            type="button"
            onClick={() => toggleGroup('assets')}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            {openGroups.assets ? (
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            )}
            <Wallet className="w-3.5 h-3.5 text-amber-pastel shrink-0" />
            <span className="truncate font-medium">Assets</span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {renderAmount(wealth.totalOtherAssets)}
            {onAddAccount ? (
              <button
                type="button"
                onClick={() => {
                  onAddAccount();
                  onActionComplete?.();
                }}
                aria-label="Add asset"
                className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>
        {openGroups.assets && assetItems.length > 0
          ? renderAccountRows('assets', assetItems)
          : null}
      </div>

      {/* Loans & Cards */}
      <div>
        <div className="flex items-center justify-between px-2 py-1 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors">
          <button
            type="button"
            onClick={() => toggleGroup('liabilities')}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            {openGroups.liabilities ? (
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
            )}
            <CreditCard className="w-3.5 h-3.5 text-coral shrink-0" />
            <span className="truncate font-medium">Loans & Cards</span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {renderAmount(wealth.totalLiabilities, {
              negative: wealth.totalLiabilities > 0,
            })}
            {onAddAccount ? (
              <button
                type="button"
                onClick={() => {
                  onAddAccount();
                  onActionComplete?.();
                }}
                aria-label="Add loan or card"
                className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>
        {openGroups.liabilities && liabilityItems.length > 0
          ? renderAccountRows('liabilities', liabilityItems, {
              negativeWhenPositive: true,
            })
          : null}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas-light text-ink-light dark:bg-canvas-dark dark:text-ink-dark flex">
      {/* ===================================================================== */}
      {/* DESKTOP LEFT SIDEBAR (>= 1024px)                                      */}
      {/* ===================================================================== */}
      <aside
        data-testid="desktop-sidebar"
        className={[
          'hidden lg:flex lg:flex-col lg:shrink-0 border-r border-black/[0.04] dark:border-white/[0.04] bg-surface-light/85 dark:bg-surface-dark/85 backdrop-blur-xl sticky top-0 h-screen transition-[width] duration-200 ease-snappy',
          collapsed ? 'lg:w-[68px] p-2.5' : 'lg:w-[264px] p-4',
        ].join(' ')}
      >
        {/* Top Brand & + Add transaction */}
        <div className="space-y-4 shrink-0">
          <div
            className={[
              'flex items-center',
              collapsed ? 'justify-center pt-1' : 'justify-between px-1.5 pt-1',
            ].join(' ')}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ValoraLogo variant="tile" size={36} />
              {!collapsed ? (
                <ValoraWordmark className="text-[17px] block leading-none tracking-[-0.02em]" />
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onAddTransaction}
            data-testid="desktop-quick-add-btn"
            aria-label={collapsed ? 'Add transaction' : undefined}
            title="Add transaction (N)"
            className={[
              'w-full flex items-center rounded-full text-sm font-semibold bg-pine text-white hover:bg-pine-deep active:scale-[0.98] transition-all duration-200 ease-spring cursor-pointer shadow-[0_2px_10px_-3px_rgba(45,122,89,0.45)]',
              collapsed ? 'justify-center p-2.5' : 'justify-between px-4 py-2.5',
            ].join(' ')}
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="w-4 h-4 shrink-0" />
              {!collapsed ? <span>Add transaction</span> : null}
            </span>
            {!collapsed ? (
              <kbd className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/20 font-mono">
                N
              </kbd>
            ) : null}
          </button>

          {/* Main Navigation */}
          <nav className="space-y-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  onMouseEnter={() => onPrefetchTab?.(item.id)}
                  onFocus={() => onPrefetchTab?.(item.id)}
                  data-testid={`nav-${item.id}`}
                  aria-label={collapsed ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={[
                    'w-full flex items-center rounded-full text-sm transition-all duration-200 ease-spring active:scale-[0.98] cursor-pointer focus:outline-none focus-visible:outline-2 focus-visible:outline-pine-text',
                    collapsed ? 'justify-center p-2.5' : 'gap-3 px-3.5 py-2.5',
                    active
                      ? 'bg-sage-mint/14 text-pine-deep dark:bg-sage-mint/18 dark:text-pine-text font-semibold shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]'
                      : 'font-medium text-ink-muted-light dark:text-ink-muted-dark hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70 hover:text-ink-light dark:hover:text-ink-dark',
                  ].join(' ')}
                >
                  {item.icon}
                  {!collapsed ? <span>{item.label}</span> : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Collapsible Live Wealth Tree (expanded only) */}
        {!collapsed ? (
          <div className="flex-1 overflow-y-auto my-4 pt-3 border-t border-black/[0.05] dark:border-white/[0.06] pr-0.5">
            {renderWealthTree()}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Footer Controls */}
        <div className="space-y-2.5 pt-3 border-t border-black/[0.05] dark:border-white/[0.06] shrink-0">
          {!collapsed ? (
            <div className="flex items-center justify-between gap-1.5 px-1">
              <SidebarSyncPill
                state={syncState}
                dirtyCount={dirtyCount}
                lastSyncedAtMs={lastSyncedAtMs}
                onClick={handleSyncPillClick}
              />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onTogglePrivacyMask}
                  aria-label={privacyMask ? 'Show amounts' : 'Hide amounts'}
                  title={privacyMask ? 'Show amounts' : 'Hide amounts'}
                  data-testid="privacy-toggle-btn"
                  className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  {privacyMask ? (
                    <EyeOff className="w-4 h-4 text-coral" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onCycleTheme}
                  aria-label={`Theme: ${theme}`}
                  title={`Theme: ${theme}`}
                  className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <ThemeIcon className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  data-testid="sidebar-collapse-btn"
                  className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <SidebarSyncPill
                state={syncState}
                dirtyCount={dirtyCount}
                lastSyncedAtMs={lastSyncedAtMs}
                compact
                onClick={handleSyncPillClick}
              />
              <button
                type="button"
                onClick={onTogglePrivacyMask}
                aria-label={privacyMask ? 'Show amounts' : 'Hide amounts'}
                title={privacyMask ? 'Show amounts' : 'Hide amounts'}
                data-testid="privacy-toggle-btn"
                className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                {privacyMask ? (
                  <EyeOff className="w-4 h-4 text-coral" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onCycleTheme}
                aria-label={`Theme: ${theme}`}
                title={`Theme: ${theme}`}
                className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <ThemeIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                data-testid="sidebar-collapse-btn"
                className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ===================================================================== */}
      {/* MAIN CONTENT + MOBILE SHELL (< 1024px)                                */}
      {/* ===================================================================== */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Top Bar (< 1024px) */}
        <header className="lg:hidden sticky top-0 z-30 bg-canvas-light/90 dark:bg-canvas-dark/90 backdrop-blur-md border-b border-black/[0.05] dark:border-white/[0.04] px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ValoraLogo variant="tile" size={32} />
            <ValoraWordmark className="text-base" />
          </div>

          <div className="flex items-center gap-1.5">
            {(() => {
              const showNetWorthAmount =
                activeTab === 'ledger' || activeTab === 'vault';
              return (
                <button
                  type="button"
                  onClick={() => setMobileWealthOpen(true)}
                  data-testid="mobile-wealth-drawer-btn"
                  aria-label="Open wealth overview"
                  title="Wealth overview"
                  className={[
                    'inline-flex items-center rounded-full text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer',
                    showNetWorthAmount ? 'gap-1.5 px-2.5 py-1.5' : 'p-2',
                  ].join(' ')}
                >
                  <Wallet className="w-4 h-4 text-pine-text" />
                  {showNetWorthAmount ? renderAmount(wealth.totalNetWorth) : null}
                </button>
              );
            })()}

            <SidebarSyncPill
              state={syncState}
              dirtyCount={dirtyCount}
              lastSyncedAtMs={lastSyncedAtMs}
              compact
              onClick={handleSyncPillClick}
            />

            <button
              type="button"
              onClick={onAddTransaction}
              data-testid="mobile-quick-add-btn"
              aria-label="Add transaction"
              title="Add transaction"
              className="p-2 rounded-full bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePrivacyMask}
              aria-label={privacyMask ? 'Show amounts' : 'Hide amounts'}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {privacyMask ? (
                <EyeOff className="w-4 h-4 text-coral" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onCycleTheme}
              aria-label={`Theme: ${theme}`}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 pb-24 lg:pb-8">
          {children}
        </main>

        {/* Mobile Bottom Tab Bar */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface-light/95 dark:bg-surface-dark/95 backdrop-blur-md border-t border-black/[0.06] dark:border-white/[0.04] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <div className="flex items-center justify-around max-w-md mx-auto">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  onPointerDown={() => onPrefetchTab?.(item.id)}
                  onFocus={() => onPrefetchTab?.(item.id)}
                  data-testid={`mobile-nav-${item.id}`}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  className={[
                    'flex flex-col items-center gap-0.5 px-1.5 py-1 rounded-xl text-[10px] font-medium cursor-pointer transition-colors',
                    active
                      ? 'text-pine-text'
                      : 'text-ink-muted-light dark:text-ink-muted-dark',
                  ].join(' ')}
                >
                  {item.icon}
                  <span>{item.mobileLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Mobile Slide-Over Wealth Drawer */}
        {mobileWealthOpen ? (
          <div
            className="lg:hidden fixed inset-0 z-50 flex"
            role="dialog"
            aria-modal="true"
            aria-label="Wealth overview"
          >
            <div
              className="fixed inset-0 bg-black/40 backdrop-blur-xs"
              onClick={() => setMobileWealthOpen(false)}
            />
            <div className="relative ml-auto w-80 max-w-[85vw] h-full bg-surface-light dark:bg-surface-dark border-l border-black/[0.08] dark:border-white/[0.08] p-4 flex flex-col shadow-xl">
              <div className="flex items-center justify-between pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
                <span className="text-sm font-semibold">Wealth overview</span>
                <button
                  type="button"
                  onClick={() => setMobileWealthOpen(false)}
                  aria-label="Close wealth drawer"
                  className="p-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto py-3">
                {renderWealthTree(() => setMobileWealthOpen(false))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
