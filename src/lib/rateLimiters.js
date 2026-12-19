import { RateLimiterRedis } from 'rate-limiter-flexible';
import { redis } from './redis.js';
import config from '../config.js';

function make(prefix, points) {
  return new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: prefix,
    points,
    duration: config.rateLimits.windowSec,
  });
}

export const generalLimiter = make('rl:general', config.rateLimits.maxRequests);
export const uploadLimiter = make('rl:upload', config.rateLimits.uploadMax);
