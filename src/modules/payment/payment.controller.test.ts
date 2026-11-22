import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as paymentService from './payment.service';
import { stripe } from '../../lib/stripe';
import { env } from '../../config/env_setup/env';

vi.mock('./payment.service', () => ({
  createCheckoutSession: vi.fn(),
  createPortalSession: vi.fn(),
  createSetupCheckoutSession: vi.fn(),
  processWebhookEvent: vi.fn(),
}));

vi.mock('../../lib/stripe', () => ({
  stripe: {
    webhooks: {
      constructEvent: vi.fn(),
    },
  },
}));

describe('PaymentController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/v1/payment/checkout', () => {
    it('should fail validation (400) if subscription tier is invalid', async () => {
      const response = await request(app)
        .post('/api/v1/payment/checkout')
        .send({ tier: 'INVALID_TIER' });

      expect(response.status).toBe(400);
    });

    it('should fail validation (400) if subscription tier is missing', async () => {
      const response = await request(app)
        .post('/api/v1/payment/checkout')
        .send({});

      expect(response.status).toBe(400);
    });

    it('should create checkout session successfully for PRO tier (200)', async () => {
      vi.mocked(paymentService.createCheckoutSession).mockResolvedValueOnce(
        'https://checkout.url',
      );

      const response = await request(app)
        .post('/api/v1/payment/checkout')
        .send({ tier: 'PRO' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ url: 'https://checkout.url' });
      expect(paymentService.createCheckoutSession).toHaveBeenCalledWith(
        'test-user-id',
        'PRO',
      );
    });

    it('should create checkout session successfully for LITE tier (200)', async () => {
      vi.mocked(paymentService.createCheckoutSession).mockResolvedValueOnce(
        'https://checkout.lite.url',
      );

      const response = await request(app)
        .post('/api/v1/payment/checkout')
        .send({ tier: 'LITE' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ url: 'https://checkout.lite.url' });
      expect(paymentService.createCheckoutSession).toHaveBeenCalledWith(
        'test-user-id',
        'LITE',
      );
    });

    it('should return 401 when unauthenticated', async () => {
      const response = await request(app)
        .post('/api/v1/payment/checkout')
        .set('x-test-unauthenticated', 'true')
        .send({ tier: 'PRO' });

      expect(response.status).toBe(401);
    });
  });

  describe('POST /api/v1/payment/portal', () => {
    it('should create customer portal session successfully (200)', async () => {
      vi.mocked(paymentService.createPortalSession).mockResolvedValueOnce(
        'https://portal.url',
      );

      const response = await request(app).post('/api/v1/payment/portal');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ url: 'https://portal.url' });
      expect(paymentService.createPortalSession).toHaveBeenCalledWith(
        'test-user-id',
      );
    });
  });

  describe('POST /api/v1/payment/setup-checkout', () => {
    it('should create setup checkout session successfully (200)', async () => {
      vi.mocked(
        paymentService.createSetupCheckoutSession,
      ).mockResolvedValueOnce('https://setup.checkout.url');

      const response = await request(app).post(
        '/api/v1/payment/setup-checkout',
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ url: 'https://setup.checkout.url' });
      expect(paymentService.createSetupCheckoutSession).toHaveBeenCalledWith(
        'test-user-id',
      );
    });
  });

  describe('POST /api/v1/payment/webhook', () => {
    it('should throw BadRequestError if signature header is missing', async () => {
      const response = await request(app)
        .post('/api/v1/payment/webhook')
        .send({ id: 'evt_123' });

      expect(response.status).toBe(400);
    });

    it('should return 500 if STRIPE_WEBHOOK_SECRET is not configured', async () => {
      const originalSecret = env.STRIPE_WEBHOOK_SECRET;
      (env as any).STRIPE_WEBHOOK_SECRET = undefined;

      try {
        const response = await request(app)
          .post('/api/v1/payment/webhook')
          .set('stripe-signature', 't=123,v1=abc')
          .send({ id: 'evt_123' });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
          error: 'Webhook secret not configured',
        });
        expect(stripe.webhooks.constructEvent).not.toHaveBeenCalled();
      } finally {
        (env as any).STRIPE_WEBHOOK_SECRET = originalSecret;
      }
    });

    it('should return 400 if webhook signature verification fails', async () => {
      vi.mocked(stripe.webhooks.constructEvent).mockImplementationOnce(() => {
        throw new Error('Invalid signature');
      });

      const response = await request(app)
        .post('/api/v1/payment/webhook')
        .set('stripe-signature', 't=123,v1=bad')
        .send({ id: 'evt_123' });

      expect(response.status).toBe(400);
      expect(response.text).toBe('Webhook Error: Invalid signature');
      expect(paymentService.processWebhookEvent).not.toHaveBeenCalled();
    });

    it('should process verified webhook events successfully (200)', async () => {
      const mockEvent = {
        id: 'evt_123',
        type: 'customer.subscription.created',
      };
      vi.mocked(stripe.webhooks.constructEvent).mockReturnValueOnce(
        mockEvent as any,
      );
      vi.mocked(paymentService.processWebhookEvent).mockResolvedValueOnce();

      const response = await request(app)
        .post('/api/v1/payment/webhook')
        .set('stripe-signature', 't=123,v1=abc')
        .send({ id: 'evt_123' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ received: true });
      expect(stripe.webhooks.constructEvent).toHaveBeenCalledWith(
        expect.any(Buffer),
        't=123,v1=abc',
        'whsec_test',
      );
      expect(paymentService.processWebhookEvent).toHaveBeenCalledWith(
        mockEvent,
      );
    });
  });
});
