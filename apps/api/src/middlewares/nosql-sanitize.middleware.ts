import { findUnsafeMongoKeyPath } from '@digital-flowers/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';

export async function nosqlSanitizeHook(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const sources: ReadonlyArray<{ name: string; value: unknown }> = [
    { name: 'body', value: request.body },
    { name: 'query', value: request.query },
    { name: 'params', value: request.params },
  ];

  for (const source of sources) {
    const unsafePath = findUnsafeMongoKeyPath(source.value, source.name);
    if (unsafePath !== null) {
      await reply.code(400).send({
        error: {
          code: 'UNSAFE_INPUT',
          message: `Request contains forbidden key at ${unsafePath}`,
        },
      });
      return;
    }
  }
}
