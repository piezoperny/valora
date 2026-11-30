package com.piezoperny.valora.sync

enum class SyncResolutionState {
    UP_TO_DATE,
    PUSH_RECOMMENDED,
    PULL_RECOMMENDED,
    CONFLICT
}

object SyncConflictDetector {
    /**
     * Compares remote Drive modifiedTimeMs against lastSyncedMs and lastLocalMutationMs.
     * A 2-second tolerance accounts for clock/upload rounding.
     */
    fun evaluate(
        remoteModifiedMs: Long?,
        lastSyncedMs: Long,
        lastLocalMutationMs: Long,
        toleranceMs: Long = 2_000L
    ): SyncResolutionState {
        val localChanged = lastLocalMutationMs > lastSyncedMs + toleranceMs
        val remoteChanged = remoteModifiedMs != null && remoteModifiedMs > lastSyncedMs + toleranceMs

        return when {
            remoteModifiedMs == null -> if (localChanged || lastSyncedMs == 0L) {
                SyncResolutionState.PUSH_RECOMMENDED
            } else {
                SyncResolutionState.UP_TO_DATE
            }
            localChanged && remoteChanged -> SyncResolutionState.CONFLICT
            remoteChanged -> SyncResolutionState.PULL_RECOMMENDED
            localChanged -> SyncResolutionState.PUSH_RECOMMENDED
            else -> SyncResolutionState.UP_TO_DATE
        }
    }
}
