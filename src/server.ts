import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { AppConfig } from './config.js';
import { checkDbHealth } from './db/client.js';
import { formatWibTimestamp } from './logger.js';

export interface ServerDeps {
  config: Pick<AppConfig, 'dryRun' | 'port'>;
  pool: pg.Pool;
  healthCheck?: (pool: pg.Pool) => Promise<boolean>;
}

export function createServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  const isHealthy = deps.healthCheck ?? checkDbHealth;

  app.get('/health', async (_request, reply) => {
    const dbUp = await isHealthy(deps.pool);
    if (!dbUp) {
      return reply.code(503).send({
        status: 'error',
        db: 'down',
      });
    }

    return reply.code(200).send({
      status: 'ok',
      db: 'up',
      dryRun: deps.config.dryRun,
      timestamp: formatWibTimestamp(),
    });
  });

  return app;
}
