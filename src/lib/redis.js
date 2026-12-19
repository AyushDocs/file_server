import Redis from 'ioredis';
import config from '../config.js';

export const redis = new Redis(config.redisUrl, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 500, 5000),
});

redis.on('error', (err) => console.error('[redis]', err.message));
