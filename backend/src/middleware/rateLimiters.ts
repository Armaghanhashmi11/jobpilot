import { rateLimit } from 'express-rate-limit'

/** Applied only to /auth/login and /auth/register — brute-force targets */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many login attempts, please try again later' },
  skipSuccessfulRequests: true,
})
