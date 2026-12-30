import type { ValoraDbClient } from '../db/dbClient';
import { APP_VERSION, formatVersionTag } from '../utils/appVersion';
import {
  BACKUP_TIERS,
  compareBackupMetaDesc,
  createLocalBackupStore,
  type BackupMetadata,
  type BackupStoreTier,
  type BackupTier,
  type LocalBackupStore,
} from './localBackupStore';

export const DAILY_RETENTION = 30;
export const MONTHLY_RETENTION = 24;
export const YEARLY_RETENTION = Number.POSITIVE_INFINITY;
export const PRE_SYNC_RETENTION = 3;

export function getTierRetentionLimit(tier: BackupStoreTier): number {
  switch (tier) {
    case 'daily':
      return DAILY_RETENTION;
    case 'monthly':
      return MONTHLY_RETENTION;
    case 'yearly':
      return YEARLY_RETENTION;
    case 'pre-sync':
      return PRE_SYNC_RETENTION;
  }
}

export function getPeriodKey(tier: BackupTier, date: Date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  switch (tier) {
    case 'daily':
      return `${year}-${month}-${day}`;
    case 'monthly':
      return `${year}-${month}`;
    case 'yearly':
      return year;
  }
}

export function formatBackupFileName(
  tier: BackupTier,
  date: Date = new Date(),
  version: string = APP_VERSION,
): string {
  return `valora-${getPeriodKey(tier, date)}-${formatVersionTag(version)}.db`;
}

export interface BackupCycleResult {
  written: BackupMetadata[];
  pruned: BackupMetadata[];
}

export class BackupManager {
  private readonly dbClient: ValoraDbClient;
  private readonly store: LocalBackupStore;
  private lastMutationDayKey: string | null = null;
  private cycleInFlight: Promise<BackupCycleResult> | null = null;
  private preSyncSeq = 0;

  constructor(options: { dbClient: ValoraDbClient; store?: LocalBackupStore }) {
    this.dbClient = options.dbClient;
    this.store = options.store ?? createLocalBackupStore();
  }

  getStore(): LocalBackupStore {
    return this.store;
  }

  async runBackupCycle(
    options: { force?: boolean; now?: Date } = {},
  ): Promise<BackupCycleResult> {
    if (this.cycleInFlight) {
      if (options.force) {
        const chained = this.cycleInFlight
          .catch(() => {})
          .then(() => this.doRunBackupCycle(options))
          .finally(() => {
            if (this.cycleInFlight === chained) {
              this.cycleInFlight = null;
            }
          });
        this.cycleInFlight = chained;
        return chained;
      }
      return this.cycleInFlight;
    }
    const current = this.doRunBackupCycle(options).finally(() => {
      if (this.cycleInFlight === current) {
        this.cycleInFlight = null;
      }
    });
    this.cycleInFlight = current;
    return current;
  }

  private async doRunBackupCycle(
    options: { force?: boolean; now?: Date },
  ): Promise<BackupCycleResult> {
    const now = options.now ?? new Date();
    const force = options.force === true;
    const written: BackupMetadata[] = [];
    const pruned: BackupMetadata[] = [];

    const existingByTier: Record<BackupTier, BackupMetadata[]> = {
      daily: await this.store.listBackups('daily'),
      monthly: await this.store.listBackups('monthly'),
      yearly: await this.store.listBackups('yearly'),
    };

    const tiersToWrite: BackupTier[] = [];
    for (const tier of BACKUP_TIERS) {
      const targetName = formatBackupFileName(tier, now);
      const existingNames = new Set(existingByTier[tier].map((b) => b.fileName));
      if (force || !existingNames.has(targetName)) {
        tiersToWrite.push(tier);
      }
    }

    if (tiersToWrite.length > 0) {
      const dbBytes = await this.dbClient.exportDatabaseBytes({ vacuum: true });
      const createdAtMs = now.getTime();
      for (const tier of tiersToWrite) {
        const fileName = formatBackupFileName(tier, now);
        const periodKey = getPeriodKey(tier, now);
        const meta: BackupMetadata = {
          tier,
          fileName,
          periodKey,
          createdAtMs,
          sizeBytes: dbBytes.byteLength,
        };
        await this.store.writeBackup({
          ...meta,
          bytes: dbBytes,
        });
        written.push(meta);

        // Update cached tier metadata in place to avoid re-listing the store during pruning
        const list = existingByTier[tier];
        const existingIdx = list.findIndex((item) => item.fileName === fileName);
        if (existingIdx >= 0) {
          list[existingIdx] = meta;
        } else {
          list.push(meta);
        }
      }
    }

    // Prune expired backups per tier using already-fetched metadata
    for (const tier of BACKUP_TIERS) {
      const limit = getTierRetentionLimit(tier);
      if (!Number.isFinite(limit)) continue;

      const list = [...existingByTier[tier]].sort(compareBackupMetaDesc);
      if (list.length > limit) {
        const expired = list.slice(limit);
        await Promise.all(
          expired.map((item) => this.store.deleteBackup(tier, item.fileName)),
        );
        pruned.push(...expired);
      }
    }

    this.lastMutationDayKey = getPeriodKey('daily', now);
    return { written, pruned };
  }

  /**
   * Writes a timestamped rolling snapshot to the dedicated `pre-sync` tier
   * (`vacuum: false`, retaining the latest 3 snapshots) without touching
   * daily/monthly/yearly GFS backups.
   */
  async runPreSyncBackup(options: { now?: Date } = {}): Promise<void> {
    const now = options.now ?? new Date();
    const dbBytes = await this.dbClient.exportDatabaseBytes({ vacuum: false });
    const createdAtMs = now.getTime();
    const iso = now.toISOString().replace(/[:.]/g, '-');
    const seq = String(++this.preSyncSeq).padStart(4, '0');
    const periodKey = `${iso}-${seq}`;
    const fileName = `valora-presync-${periodKey}-${formatVersionTag()}.db`;

    const existing = await this.store.listBackups('pre-sync');
    const meta: BackupMetadata<'pre-sync'> = {
      tier: 'pre-sync',
      fileName,
      periodKey,
      createdAtMs,
      sizeBytes: dbBytes.byteLength,
    };
    await this.store.writeBackup({
      ...meta,
      bytes: dbBytes,
    });

    const combined = [...existing.filter((item) => item.fileName !== fileName), meta].sort(
      compareBackupMetaDesc,
    );
    if (combined.length > PRE_SYNC_RETENTION) {
      const expired = combined.slice(PRE_SYNC_RETENTION);
      for (const item of expired) {
        await this.store.deleteBackup('pre-sync', item.fileName);
      }
    }
  }

  async listPreSyncBackups(): Promise<BackupMetadata<'pre-sync'>[]> {
    return this.store.listBackups('pre-sync');
  }

  async listAllBackups(): Promise<Record<BackupTier, BackupMetadata[]>> {
    const [daily, monthly, yearly] = await Promise.all([
      this.store.listBackups('daily'),
      this.store.listBackups('monthly'),
      this.store.listBackups('yearly'),
    ]);
    return { daily, monthly, yearly };
  }

  async readBackupBytes(tier: BackupStoreTier, fileName: string): Promise<Uint8Array | null> {
    return this.store.readBackup(tier, fileName);
  }

  async restoreFromBackup(tier: BackupStoreTier, fileName: string): Promise<void> {
    const bytes = await this.store.readBackup(tier, fileName);
    if (!bytes) {
      throw new Error(`Backup not found: ${tier}/${fileName}`);
    }
    await this.dbClient.importDatabaseBytes(bytes);
  }

  schedulePostReadyBackup(delayMs = 3000): () => void {
    const timer = setTimeout(() => {
      void this.runBackupCycle().catch(() => {
        // non-fatal background backup
      });
    }, delayMs);
    return () => clearTimeout(timer);
  }

  notifyMutation(now: Date = new Date()): void {
    const todayKey = getPeriodKey('daily', now);
    if (this.lastMutationDayKey !== todayKey) {
      void this.runBackupCycle({ now }).catch(() => {
        // non-fatal background backup
      });
    }
  }
}

export function createBackupManager(options: {
  dbClient: ValoraDbClient;
  store?: LocalBackupStore;
}): BackupManager {
  return new BackupManager(options);
}
