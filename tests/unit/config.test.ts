import { describe, expect, it } from 'vitest';
import { createConfig, DEFAULT_CONFIG } from '../../src/config';


describe('healing config', () => {
  it('defaults to a fast probe and Playwright-like action timeout', () => {
    expect(DEFAULT_CONFIG.probeTimeout).toBeLessThan(5000);
    expect(DEFAULT_CONFIG.timeout).toBeGreaterThanOrEqual(5000);
    expect(DEFAULT_CONFIG.failOnReview).toBe(false);
  });

  it('allows callers to override timeout and review strictness', () => {
    const config = createConfig({
      timeout: 8000,
      probeTimeout: 200,
      failOnReview: true,
    });

    expect(config.timeout).toBe(8000);
    expect(config.probeTimeout).toBe(200);
    expect(config.failOnReview).toBe(true);
    expect(config.confidenceThreshold).toBe(DEFAULT_CONFIG.confidenceThreshold);
  });

  it('deprecates captureScreenshots without throwing', () => {
    const config = createConfig({ captureScreenshots: true });
    expect(config.captureScreenshots).toBe(false);
    expect(DEFAULT_CONFIG.healAbsenceQueries).toBe(false);
    expect(DEFAULT_CONFIG.fastHeal).toBe(false);
    expect(DEFAULT_CONFIG.healGraceTimeout).toBe(2000);
  });
});
