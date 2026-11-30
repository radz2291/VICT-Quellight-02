import { createHash } from 'node:crypto';
import { selectedConversationIdentity } from './activation.js';

type ProviderRequest = {
  messages?: { role?: string; content?: string | { text?: string }[] }[];
  tools?: unknown[];
};

function textParts(message: NonNullable<ProviderRequest['messages']>[number]) {
  if (typeof message?.content === 'string') return [message.content];
  if (!Array.isArray(message?.content)) return [];
  return message.content.flatMap(part => typeof part?.text === 'string' ? [part.text] : []);
}

/** Inspect the request body returned by the established provider SDK after dispatch.
 * An operator nonce limits evidence to the synthetic release turn. */
export function observeIdentitySmoke(turnId: string, input: string) {
  const marker = process.env.QUELLIGHT_IDENTITY_RECEIPT_MARKER;
  const identity = selectedConversationIdentity;
  if (!identity || !marker || !input.startsWith(marker + '\n')) return undefined;

  return (result: unknown, elapsedMs: number) => {
    const call = result as {
      request?: { body?: unknown };
      stream?: ReadableStream<{ type?: string; usage?: { inputTokens?: number; outputTokens?: number } }>;
    } | null;
    try {
      const body = call?.request?.body;
      const serialized = typeof body === 'string' ? body : JSON.stringify(body);
      if (!serialized) return result;
      const request = JSON.parse(serialized) as ProviderRequest;
      if (!Array.isArray(request?.messages)) return result;
      const instructions = request.messages.filter(message => message?.role === 'system').flatMap(textParts);
      const matches = request.messages.flatMap(textParts).reduce((count, text) => count + text.split(identity).length - 1, 0);
      const receipt = {
        turnId, elapsedMs, matches, systemPrefix: instructions.some(text => text.startsWith(identity + '\n')),
        identityBytes: Buffer.byteLength(identity),
        identitySha256: createHash('sha256').update(identity).digest('hex'),
        roomPurpose: instructions.some(text => text.includes('<room-purpose>')),
        responseGuidance: instructions.some(text => text.includes('<response-guidance>')),
        deskContext: instructions.some(text => text.includes('<desk-context>')),
        tools: Array.isArray(request.tools) ? request.tools.length : 0,
        inputBytes: Buffer.byteLength(serialized),
      };
      console.info('QUELLIGHT_IDENTITY_INPUT', JSON.stringify(receipt));
      if (!call?.stream) return result;
      return { ...call, stream: call.stream.pipeThrough(new TransformStream({
        transform(part, controller) {
          if (part.type === 'finish') {
            console.info('QUELLIGHT_IDENTITY_USAGE', JSON.stringify({ turnId,
              inputTokens: part.usage?.inputTokens, outputTokens: part.usage?.outputTokens }));
          }
          controller.enqueue(part);
        },
      })) };
    } catch {
      console.info('QUELLIGHT_IDENTITY_RECEIPT_UNAVAILABLE');
      return result;
    }
  };
}
