import { setTimeout as delay } from 'node:timers/promises';
import { isDurableStreamKind, type AgentStreamLedgerStore } from '@victframework/runtime';

function databaseUnavailable(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'HOSTED_DATABASE_UNAVAILABLE';
}

/** Reads and sequence-guarded projection writes are safe to repeat. */
export async function retryTurnDatabase<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (!databaseUnavailable(error) || attempt >= 2) throw error;
      await delay(250 * (attempt + 1));
    }
  }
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
