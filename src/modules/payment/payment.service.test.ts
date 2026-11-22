import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as paymentService from './payment.service';
import { prisma } from '../../lib/prisma';
import { stripe } from '../../lib/stripe';
import { UserTier } from '../users/user.service';
import { env } from '../../config/env_setup/env';
import { NotFoundError, BadRequestError } from '../../lib/errors';

vi.mock('../../lib/stripe', () => ({
  stripe: {
    customers: {
      create: vi.fn(),
      update: vi.fn(),
    },
    checkout: {
      sessions: {
        create: vi.fn(),
      },
    },
    billingPortal: {
      sessions: {
        create: vi.fn(),
      },
    },
    setupIntents: {
      retrieve: vi.fn(),
    },
    subscriptions: {
      create: vi.fn(),
    },
    webhooks: {
      constructEvent: vi.fn(),
    },
  },
}));

describe('PaymentService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createCheckoutSession', () => {
    it('should throw NotFoundError if user does not exist', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(
        paymentService.createCheckoutSession('user_1', UserTier.PRO),
      ).rejects.toThrow(NotFoundError);
    });

    it('should create customer on stripe if stripeCustomerId is missing', async () => {
      const mockUser = {
        id: 'user_1',
        email: 'test@example.com',
        displayName: 'Test User',
        stripeCustomerId: null,
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.customers.create).mockResolvedValueOnce({
        id: 'cus_new',
      } as any);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: 'https://checkout.url',
      } as any);

      const url = await paymentService.createCheckoutSession(
        'user_1',
        UserTier.PRO,
      );

      expect(stripe.customers.create).toHaveBeenCalledWith({
        email: 'test@example.com',
        name: 'Test User',
        metadata: { userId: 'user_1' },
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user_1' },
        data: { stripeCustomerId: 'cus_new' },
      });
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
        customer: 'cus_new',
        mode: 'subscription',
        payment_method_types: ['card'],
        line_items: [{ price: 'price_pro', quantity: 1 }],
        success_url: 'https://test.audiosass.com/success',
        cancel_url: 'https://test.audiosass.com/cancel',
      });
      expect(url).toBe('https://checkout.url');
    });

    it('should reuse existing stripeCustomerId and resolve LITE price ID', async () => {
      const mockUser = {
        id: 'user_1',
        email: 'test@example.com',
        displayName: 'Test User',
        stripeCustomerId: 'cus_existing',
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: 'https://checkout.lite.url',
      } as any);

      const url = await paymentService.createCheckoutSession(
        'user_1',
        UserTier.LITE,
      );

      expect(stripe.customers.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
        customer: 'cus_existing',
        mode: 'subscription',
        payment_method_types: ['card'],
        line_items: [{ price: 'price_lite', quantity: 1 }],
        success_url: 'https://test.audiosass.com/success',
        cancel_url: 'https://test.audiosass.com/cancel',
      });
      expect(url).toBe('https://checkout.lite.url');
    });

    it('should throw Error if Stripe checkout session URL is null', async () => {
      const mockUser = {
        id: 'user_1',
        stripeCustomerId: 'cus_123',
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: null,
      } as any);

      await expect(
        paymentService.createCheckoutSession('user_1', UserTier.PRO),
      ).rejects.toThrow('Failed to generate Stripe checkout session URL');
    });

    it('should throw BadRequestError if LITE price ID is placeholder', async () => {
      const mockUser = {
        id: 'user_1',
        stripeCustomerId: 'cus_123',
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      const originalPriceId = env.STRIPE_LITE_PRICE_ID;
      env.STRIPE_LITE_PRICE_ID = 'price_lite_placeholder';

      try {
        await expect(
          paymentService.createCheckoutSession('user_1', UserTier.LITE),
        ).rejects.toThrow(BadRequestError);
      } finally {
        env.STRIPE_LITE_PRICE_ID = originalPriceId;
      }
    });

    it('should throw BadRequestError if price ID is not properly configured', async () => {
      const mockUser = {
        id: 'user_1',
        email: 'test@example.com',
        displayName: 'Test User',
        stripeCustomerId: 'cus_123',
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      const originalPriceId = env.STRIPE_PRO_PRICE_ID;
      env.STRIPE_PRO_PRICE_ID = 'price_pro_placeholder';

      try {
        await expect(
          paymentService.createCheckoutSession('user_1', UserTier.PRO),
        ).rejects.toThrow(BadRequestError);
      } finally {
        env.STRIPE_PRO_PRICE_ID = originalPriceId;
      }
    });
  });

  describe('createPortalSession', () => {
    it('should throw NotFoundError if user does not exist', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(
        paymentService.createPortalSession('user_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw BadRequestError if user lacks stripeCustomerId', async () => {
      const mockUser = { id: 'user_1', stripeCustomerId: null } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      await expect(
        paymentService.createPortalSession('user_1'),
      ).rejects.toThrow(BadRequestError);
    });

    it('should call billingPortal session create and return url', async () => {
      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.billingPortal.sessions.create).mockResolvedValueOnce({
        url: 'https://billing.portal.url',
      } as any);

      const url = await paymentService.createPortalSession('user_1');

      expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
        customer: 'cus_123',
        return_url: 'https://test.audiosass.com/success', // Success URL mocked in setup
      });
      expect(url).toBe('https://billing.portal.url');
    });
  });

  describe('createSetupCheckoutSession', () => {
    it('should throw NotFoundError if user does not exist', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(
        paymentService.createSetupCheckoutSession('user_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw BadRequestError if STRIPE_API_PRICE_ID is not configured', async () => {
      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = undefined;

      try {
        await expect(
          paymentService.createSetupCheckoutSession('user_1'),
        ).rejects.toThrow(BadRequestError);
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });

    it('should create customer on stripe if missing and return setup session url', async () => {
      const mockUser = {
        id: 'user_1',
        email: 'test@example.com',
        displayName: 'Test User',
        stripeCustomerId: null,
      } as any;

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = 'price_api_metered';

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.customers.create).mockResolvedValueOnce({
        id: 'cus_setup',
      } as any);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: 'https://setup.checkout.url',
      } as any);

      try {
        const url = await paymentService.createSetupCheckoutSession('user_1');

        expect(stripe.customers.create).toHaveBeenCalledWith({
          email: 'test@example.com',
          name: 'Test User',
          metadata: { userId: 'user_1' },
        });
        expect(prisma.user.update).toHaveBeenCalledWith({
          where: { id: 'user_1' },
          data: { stripeCustomerId: 'cus_setup' },
        });
        expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
          customer: 'cus_setup',
          mode: 'setup',
          currency: 'usd', // <-- ADDED HERE TO MATCH IMPLEMENTATION
          success_url: expect.any(String),
          cancel_url: expect.any(String),
        });
        expect(url).toBe('https://setup.checkout.url');
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });

    it('should reuse existing stripeCustomerId for setup checkout session', async () => {
      const mockUser = {
        id: 'user_1',
        email: 'test@example.com',
        displayName: 'Test User',
        stripeCustomerId: 'cus_existing',
      } as any;

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = 'price_api_metered';

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: 'https://setup.existing.url',
      } as any);

      try {
        const url = await paymentService.createSetupCheckoutSession('user_1');

        expect(stripe.customers.create).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
          customer: 'cus_existing',
          mode: 'setup',
          currency: 'usd',
          success_url: 'https://test.audiosass.com/success',
          cancel_url: 'https://test.audiosass.com/cancel',
        });
        expect(url).toBe('https://setup.existing.url');
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });

    it('should throw Error if Stripe setup session URL is null', async () => {
      const mockUser = {
        id: 'user_1',
        stripeCustomerId: 'cus_123',
      } as any;

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = 'price_api_metered';

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.checkout.sessions.create).mockResolvedValueOnce({
        url: null,
      } as any);

      try {
        await expect(
          paymentService.createSetupCheckoutSession('user_1'),
        ).rejects.toThrow('Failed to generate Stripe setup session URL');
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });
  });

  describe('processWebhookEvent', () => {
    it('should upsert subscription on customer.subscription.created', async () => {
      const mockEvent = {
        type: 'customer.subscription.created',
        data: {
          object: {
            id: 'sub_123',
            customer: 'cus_123',
            status: 'active',
            items: {
              data: [{ price: { id: 'price_pro' } }],
            },
            current_period_start: 1718000000,
            current_period_end: 1720000000,
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { stripeCustomerId: 'cus_123' },
      });
      expect(prisma.subscription.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { stripeSubscriptionId: 'sub_123' },
          create: expect.objectContaining({
            userId: 'user_1',
            stripeSubscriptionId: 'sub_123',
            stripePriceId: 'price_pro',
            status: 'active',
          }),
        }),
      );
    });

    it('should cancel subscription on customer.subscription.deleted', async () => {
      const mockEvent = {
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_123',
          },
        },
      } as any;

      vi.mocked(prisma.subscription.update).mockResolvedValueOnce({} as any);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.subscription.update).toHaveBeenCalledWith({
        where: { stripeSubscriptionId: 'sub_123' },
        data: { status: 'canceled' },
      });
    });

    it('should upsert payment on invoice.payment_succeeded', async () => {
      const mockEvent = {
        type: 'invoice.payment_succeeded',
        data: {
          object: {
            id: 'inv_123',
            amount_paid: 1500,
            currency: 'usd',
            customer: 'cus_123',
            payment_intent: 'pi_123',
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(prisma.payment.upsert).mockResolvedValueOnce({} as any);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.payment.upsert).toHaveBeenCalledWith({
        where: { stripePaymentIntentId: 'pi_123' },
        update: { status: 'succeeded' },
        create: {
          userId: 'user_1',
          stripePaymentIntentId: 'pi_123',
          amount: 1500,
          currency: 'usd',
          status: 'succeeded',
        },
      });
    });

    it('should upsert subscription on customer.subscription.updated using item-level period timestamps', async () => {
      const mockEvent = {
        type: 'customer.subscription.updated',
        data: {
          object: {
            id: 'sub_456',
            customer: 'cus_456',
            status: 'past_due',
            items: {
              data: [
                {
                  price: { id: 'price_lite' },
                  current_period_start: 1718000000,
                  current_period_end: 1720000000,
                },
              ],
            },
          },
        },
      } as any;

      const mockUser = { id: 'user_2', stripeCustomerId: 'cus_456' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.subscription.upsert).toHaveBeenCalledWith({
        where: { stripeSubscriptionId: 'sub_456' },
        update: {
          stripePriceId: 'price_lite',
          status: 'past_due',
          currentPeriodStart: new Date(1718000000 * 1000),
          currentPeriodEnd: new Date(1720000000 * 1000),
        },
        create: {
          userId: 'user_2',
          stripeSubscriptionId: 'sub_456',
          stripePriceId: 'price_lite',
          status: 'past_due',
          currentPeriodStart: new Date(1718000000 * 1000),
          currentPeriodEnd: new Date(1720000000 * 1000),
        },
      });
    });

    it('should fallback to default period dates when subscription period timestamps are missing', async () => {
      const mockEvent = {
        type: 'customer.subscription.created',
        data: {
          object: {
            id: 'sub_no_dates',
            customer: 'cus_123',
            status: 'active',
            items: {
              data: [{ price: { id: 'price_pro' } }],
            },
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.subscription.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            currentPeriodStart: expect.any(Date),
            currentPeriodEnd: expect.any(Date),
          }),
        }),
      );
    });

    it('should skip subscription upsert if subscription has no price items', async () => {
      const mockEvent = {
        type: 'customer.subscription.created',
        data: {
          object: {
            id: 'sub_empty',
            customer: 'cus_123',
            status: 'active',
            items: { data: [] },
          },
        },
      } as any;

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    });

    it('should skip subscription upsert if user is not found for stripeCustomerId', async () => {
      const mockEvent = {
        type: 'customer.subscription.updated',
        data: {
          object: {
            id: 'sub_123',
            customer: 'cus_missing',
            status: 'active',
            items: { data: [{ price: { id: 'price_pro' } }] },
          },
        },
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    });

    it('should not throw if customer.subscription.deleted fails to update missing subscription', async () => {
      const mockEvent = {
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_missing',
          },
        },
      } as any;

      vi.mocked(prisma.subscription.update).mockRejectedValueOnce(
        new Error('Record to update not found.'),
      );

      await expect(
        paymentService.processWebhookEvent(mockEvent),
      ).resolves.toBeUndefined();
    });

    it('should skip logging $0 invoice on invoice.paid', async () => {
      const mockEvent = {
        type: 'invoice.paid',
        data: {
          object: {
            id: 'inv_zero',
            amount_paid: 0,
            currency: 'usd',
            customer: 'cus_123',
          },
        },
      } as any;

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.payment.upsert).not.toHaveBeenCalled();
    });

    it('should fallback to invoice.id when payment_intent is missing on invoice.paid', async () => {
      const mockEvent = {
        type: 'invoice.paid',
        data: {
          object: {
            id: 'inv_no_pi',
            amount_paid: 2000,
            currency: 'usd',
            customer: 'cus_123',
            payment_intent: null,
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(prisma.payment.upsert).mockResolvedValueOnce({} as any);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.payment.upsert).toHaveBeenCalledWith({
        where: { stripePaymentIntentId: 'inv_no_pi' },
        update: { status: 'succeeded' },
        create: {
          userId: 'user_1',
          stripePaymentIntentId: 'inv_no_pi',
          amount: 2000,
          currency: 'usd',
          status: 'succeeded',
        },
      });
    });

    it('should skip payment upsert on invoice.payment_succeeded if user is not found', async () => {
      const mockEvent = {
        type: 'invoice.payment_succeeded',
        data: {
          object: {
            id: 'inv_123',
            amount_paid: 1500,
            currency: 'usd',
            customer: 'cus_missing',
            payment_intent: 'pi_123',
          },
        },
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.payment.upsert).not.toHaveBeenCalled();
    });

    it('should upsert failed payment on invoice.payment_failed', async () => {
      const mockEvent = {
        type: 'invoice.payment_failed',
        data: {
          object: {
            id: 'inv_fail',
            amount_due: 2500,
            currency: 'usd',
            customer: 'cus_123',
            payment_intent: 'pi_fail',
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(prisma.payment.upsert).mockResolvedValueOnce({} as any);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.payment.upsert).toHaveBeenCalledWith({
        where: { stripePaymentIntentId: 'pi_fail' },
        update: { status: 'failed' },
        create: {
          userId: 'user_1',
          stripePaymentIntentId: 'pi_fail',
          amount: 2500,
          currency: 'usd',
          status: 'failed',
        },
      });
    });

    it('should fallback to invoice.id and skip if user not found on invoice.payment_failed', async () => {
      const mockEvent = {
        type: 'invoice.payment_failed',
        data: {
          object: {
            id: 'inv_fail_no_user',
            amount_due: 2500,
            currency: 'usd',
            customer: 'cus_missing',
            payment_intent: null,
          },
        },
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.payment.upsert).not.toHaveBeenCalled();
    });

    it('should ignore checkout.session.completed when mode is not setup', async () => {
      const mockEvent = {
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_sub',
            mode: 'subscription',
            customer: 'cus_123',
          },
        },
      } as any;

      await paymentService.processWebhookEvent(mockEvent);

      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(stripe.setupIntents.retrieve).not.toHaveBeenCalled();
    });

    it('should abort checkout.session.completed setup flow if user is not found', async () => {
      const mockEvent = {
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_setup',
            mode: 'setup',
            customer: 'cus_missing',
            setup_intent: 'seti_123',
          },
        },
      } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await paymentService.processWebhookEvent(mockEvent);

      expect(stripe.setupIntents.retrieve).not.toHaveBeenCalled();
    });

    it('should abort checkout.session.completed setup flow if STRIPE_API_PRICE_ID is not configured', async () => {
      const mockEvent = {
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_setup',
            mode: 'setup',
            customer: 'cus_123',
            setup_intent: 'seti_123',
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = undefined;

      try {
        await paymentService.processWebhookEvent(mockEvent);
        expect(stripe.setupIntents.retrieve).not.toHaveBeenCalled();
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });

    it('should vault payment method and create metered subscription on checkout.session.completed setup mode', async () => {
      const mockEvent = {
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_setup',
            mode: 'setup',
            customer: 'cus_123',
            setup_intent: 'seti_123',
          },
        },
      } as any;

      const mockUser = { id: 'user_1', stripeCustomerId: 'cus_123' } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
      vi.mocked(stripe.setupIntents.retrieve).mockResolvedValueOnce({
        payment_method: 'pm_123',
      } as any);
      vi.mocked(stripe.customers.update).mockResolvedValueOnce({} as any);
      vi.mocked(stripe.subscriptions.create).mockResolvedValueOnce({
        id: 'sub_metered_123',
      } as any);

      const originalPriceId = env.STRIPE_API_PRICE_ID;
      (env as any).STRIPE_API_PRICE_ID = 'price_api_metered';

      try {
        await paymentService.processWebhookEvent(mockEvent);

        expect(stripe.setupIntents.retrieve).toHaveBeenCalledWith('seti_123');
        expect(stripe.customers.update).toHaveBeenCalledWith('cus_123', {
          invoice_settings: { default_payment_method: 'pm_123' },
        });
        expect(stripe.subscriptions.create).toHaveBeenCalledWith({
          customer: 'cus_123',
          items: [{ price: 'price_api_metered' }],
        });
      } finally {
        (env as any).STRIPE_API_PRICE_ID = originalPriceId;
      }
    });

    it('should handle unknown webhook event types gracefully', async () => {
      const mockEvent = {
        type: 'customer.created',
        data: { object: {} },
      } as any;

      await expect(
        paymentService.processWebhookEvent(mockEvent),
      ).resolves.toBeUndefined();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });
});
