import type { ValoraDbClient } from '../db/dbClient';
import {
  BACKUP_TIERS,
  createLocalBackupStore,
  type BackupMetadata,
  type BackupTier,
  type LocalBackupStore,
} from './localBackupStore';

export const DAILY_RETENTION = 30;
export const MONTHLY_RETENTION = 24;
export const YEARLY_RETENTION = Number.POSITIVE_INFINITY;

export function getTierRetentionLimit(tier: BackupTier): number {
  switch (tier) {
    case 'daily':
      return DAILY_RETENTION;
    case 'monthly':
      return MONTHLY_RETENTION;
    case 'yearly':
      return YEARLY_RETENTION;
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

export function formatBackupFileName(tier: BackupTier, date: Date = new Date()): string {
  return `valora-${getPeriodKey(tier, date)}.db`;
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
      const exists = existingByTier[tier].some((b) => b.fileName === targetName);
      if (force || !exists) {
        tiersToWrite.push(tier);
      }
    }

    if (tiersToWrite.length > 0) {
      const dbBytes = await this.dbClient.exportDatabaseBytes({ vacuum: true });
      const createdAtMs = now.getTime();
      for (const tier of tiersToWrite) {
        const fileName = formatBackupFileName(tier, now);
        const periodKey = getPeriodKey(tier, now);
        const record = {
          tier,
          fileName,
          periodKey,
          createdAtMs,
          sizeBytes: dbBytes.byteLength,
          bytes: dbBytes,
        };
        await this.store.writeBackup(record);
        written.push({
          tier,
          fileName,
          periodKey,
          createdAtMs,
          sizeBytes: dbBytes.byteLength,
        });
      }
    }

    // Prune expired backups per tier
    for (const tier of BACKUP_TIERS) {
      const limit = getTierRetentionLimit(tier);
      if (!Number.isFinite(limit)) continue;

      const list = (await this.store.listBackups(tier)).sort((a, b) =>
        b.periodKey.localeCompare(a.periodKey),
      );
      if (list.length > limit) {
        const expired = list.slice(limit);
        for (const item of expired) {
          await this.store.deleteBackup(tier, item.fileName);
          pruned.push(item);
        }
      }
    }

    this.lastMutationDayKey = getPeriodKey('daily', now);
    return { written, pruned };
  }

  async listAllBackups(): Promise<Record<BackupTier, BackupMetadata[]>> {
    const [daily, monthly, yearly] = await Promise.all([
      this.store.listBackups('daily'),
      this.store.listBackups('monthly'),
      this.store.listBackups('yearly'),
    ]);
    return { daily, monthly, yearly };
  }

  async readBackupBytes(tier: BackupTier, fileName: string): Promise<Uint8Array | null> {
    return this.store.readBackup(tier, fileName);
  }

  async restoreFromBackup(tier: BackupTier, fileName: string): Promise<void> {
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
