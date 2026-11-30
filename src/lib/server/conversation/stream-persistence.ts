import { setTimeout as delay } from 'node:timers/promises';
import { isDurableStreamKind, type AgentStreamLedgerStore, type AgentTurnStore } from '@victframework/runtime';

const transientCodes = new Set([
  'HOSTED_DATABASE_UNAVAILABLE', '25P03', '25P04', '55P03', '57P01', '57P03', '08006',
  'ECONNRESET', 'ETIMEDOUT', 'EPIPE',
]);
function databaseUnavailable(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error &&
    typeof error.code === 'string' && transientCodes.has(error.code);
}

/** Use only for reads and writes with an idempotent command or durable guard. */
export async function retryTurnDatabase<T>(operation: () => Promise<T>, onRetry?: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (!databaseUnavailable(error) || attempt >= 2) throw error;
      onRetry?.();
      await delay(250 * (attempt + 1));
    }
  }
}

/** Keep the executor's exact terminal command separate from the control service's failure fallback. */
export function recoverTurnStore(turns: AgentTurnStore,
  diagnostic?: (boundary: 'indexed-correlation' | 'indexed-settlement', state: 'retry' | 'confirmed') => void): AgentTurnStore {
  return {
    ...turns,
    recordTurnCorrelation: (...args) => retryTurnDatabase(() => turns.recordTurnCorrelation(...args),
      () => diagnostic?.('indexed-correlation', 'retry')),
    async completeTurn(command) {
      for (let attempt = 0; ; attempt++) {
        try { return await turns.completeTurn(command); }
        catch (error) {
          if (!databaseUnavailable(error)) throw error;
          const saved = await retryTurnDatabase(() => turns.getTurn(command.turnId));
          if (saved?.turnId === command.turnId && saved.status === command.status &&
            saved.terminalAt === command.at && saved.errorCode === command.errorCode) {
            diagnostic?.('indexed-settlement', 'confirmed');
            return saved;
          }
          if (!saved || saved.terminalAt !== undefined || attempt >= 2) throw error;
          diagnostic?.('indexed-settlement', 'retry');
          await delay(250 * (attempt + 1));
        }
      }
    },
  };
}

/** One serializing hub owns this stream under the admitted conversation lease. */
export function recoverTurnStreamLedger(ledger: AgentStreamLedgerStore, streamId: string): AgentStreamLedgerStore {
  let confirmedSequence: number | undefined;
  return {
    listEventsFrom: (id, after, limit) => ledger.listEventsFrom(id, after, limit),
    listStreamIds: () => ledger.listStreamIds(),
    async latestSeq(id) {
      const seq = await retryTurnDatabase(() => ledger.latestSeq(id));
      if (id === streamId) confirmedSequence ??= seq;
      return seq;
    },
    async appendEvent(command) {
      if (command.streamId !== streamId || confirmedSequence === undefined) throw new Error('STREAM_SEQUENCE_UNVERIFIED');
      const expected = confirmedSequence + 1;
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await ledger.appendEvent(command);
          if (result.seq !== expected) throw new Error('STREAM_SEQUENCE_UNVERIFIED');
          confirmedSequence = result.seq;
          return result;
        } catch (error) {
          if (!databaseUnavailable(error)) throw error;
          // A lost COMMIT acknowledgement can leave an already-assigned sequence.
          // Read the same fenced stream before deciding whether a repeat is safe.
          const durableSequence = await retryTurnDatabase(() => ledger.latestSeq(streamId));
          if (durableSequence === expected) {
            const persisted = isDurableStreamKind(command.kind);
            if (persisted) {
              const [entry] = await retryTurnDatabase(() => ledger.listEventsFrom(streamId, expected - 1, 1));
              if (entry?.seq !== expected || entry.kind !== command.kind || entry.payload !== command.payload ||
                entry.createdAt !== command.at) throw error;
            }
            // For transient kinds the serializing hub supplies the only pending
            // event, and the committed stream clock is its durable record.
            confirmedSequence = expected;
            return { seq: expected, persisted };
          }
          if (durableSequence !== confirmedSequence || attempt >= 1) throw error;
        }
      }
    },
  };
}
