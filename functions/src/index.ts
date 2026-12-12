import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";

initializeApp();

const db = getFirestore();
const cashfreeAppId = defineSecret("CASHFREE_APP_ID");
const cashfreeSecretKey = defineSecret("CASHFREE_SECRET_KEY");
const cashfreeEnvironment = defineSecret("CASHFREE_ENV");

const CASHFREE_API_VERSION = "2023-08-01";
const CASHFREE_ORDER_ID_PATTERN = /^[a-zA-Z0-9_-]{3,50}$/;

type CashfreeOrder = {
  order_id?: string;
  order_amount?: number;
  order_currency?: string;
  order_status?: string;
  customer_details?: { customer_id?: string };
};

type CashfreePayment = {
  cf_payment_id?: string | number;
  order_id?: string;
  payment_status?: string;
  payment_amount?: number;
  payment_currency?: string;
  is_captured?: boolean;
  bank_reference?: string;
};

function getCashfreeBaseUrl(environment: string): string {
  return environment === "production"
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
}

function normalizeAmount(value: unknown): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpsError("failed-precondition", "The stored order amount is invalid.");
  }
  return Math.round(amount * 100) / 100;
}

function normalizedCurrency(value: unknown): string {
  return String(value || "").trim().toUpperCase();
}

export const verifyCashfreePayment = onCall(
  {
    region: "asia-south1",
    secrets: [cashfreeAppId, cashfreeSecretKey, cashfreeEnvironment],
    timeoutSeconds: 30,
    memory: "256MiB"
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Please sign in before verifying payment.");
    }

    const uid = request.auth.uid;
    const firestoreOrderId = String(request.data?.firestoreOrderId || "").trim();
    const orderId = String(request.data?.orderId || "").trim();

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(firestoreOrderId) ||
        !CASHFREE_ORDER_ID_PATTERN.test(orderId)) {
      throw new HttpsError("invalid-argument", "A valid LIFORA order and Cashfree order ID are required.");
    }

    const expectedPrefix = `cf_${firestoreOrderId}_`;
    if (!orderId.startsWith(expectedPrefix)) {
      throw new HttpsError("permission-denied", "The Cashfree order does not match this LIFORA order.");
    }

    const orderRef = db.collection("orders").doc(firestoreOrderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "The LIFORA order was not found.");
    }

    const order = orderSnap.data() || {};
    if (order.userId !== uid || order.paymentMethod !== "cashfree") {
      throw new HttpsError("permission-denied", "You are not allowed to verify this order.");
    }
    if (!["pending", "payment_failed"].includes(String(order.status || ""))) {
      if (order.gatewayVerified === true && order.gatewayOrderId === orderId) {
        return {
          verified: true,
          orderStatus: "PAID",
          orderId,
          paymentId: String(order.gatewayPaymentId || order.transactionRef || "")
        };
      }
      throw new HttpsError("failed-precondition", "This order is not eligible for payment verification.");
    }

    const appId = cashfreeAppId.value().trim();
    const secretKey = cashfreeSecretKey.value().trim();
    const environment = cashfreeEnvironment.value().trim().toLowerCase() === "production"
      ? "production"
      : "sandbox";
    if (!appId || !secretKey) {
      throw new HttpsError("failed-precondition", "Cashfree server credentials are not configured.");
    }

    const baseUrl = getCashfreeBaseUrl(environment);
    const headers = {
      "x-client-id": appId,
      "x-client-secret": secretKey,
      "x-api-version": CASHFREE_API_VERSION
    };

    const orderResponse = await fetch(`${baseUrl}/orders/${encodeURIComponent(orderId)}`, {
      method: "GET",
      headers
    });
    if (!orderResponse.ok) {
      throw new HttpsError("unavailable", "Cashfree order status could not be retrieved.");
    }
    const cashfreeOrder = await orderResponse.json() as CashfreeOrder;

    if (cashfreeOrder.order_id !== orderId) {
      throw new HttpsError("failed-precondition", "Cashfree returned a different order ID.");
    }

    const expectedAmount = normalizeAmount(order.amount);
    const cashfreeAmount = normalizeAmount(cashfreeOrder.order_amount);
    const expectedCurrency = normalizedCurrency(order.currency);
    const cashfreeCurrency = normalizedCurrency(cashfreeOrder.order_currency);
    const expectedCustomerId = uid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 50) || "lifora_user";

    if (cashfreeAmount !== expectedAmount ||
        !expectedCurrency ||
        cashfreeCurrency !== expectedCurrency ||
        cashfreeOrder.customer_details?.customer_id !== expectedCustomerId) {
      throw new HttpsError("failed-precondition", "Cashfree order details do not match the LIFORA order.");
    }

    const orderStatus = String(cashfreeOrder.order_status || "").toUpperCase();
    if (orderStatus !== "PAID") {
      return { verified: false, orderStatus, orderId, paymentId: "" };
    }

    const paymentsResponse = await fetch(
      `${baseUrl}/orders/${encodeURIComponent(orderId)}/payments`,
      { method: "GET", headers }
    );
    if (!paymentsResponse.ok) {
      throw new HttpsError("unavailable", "Cashfree payment details could not be retrieved.");
    }
    const payments = await paymentsResponse.json() as CashfreePayment[];
    if (!Array.isArray(payments)) {
      throw new HttpsError("data-loss", "Cashfree returned an invalid payments response.");
    }

    const successfulPayment = payments.find((payment) =>
      String(payment.payment_status || "").toUpperCase() === "SUCCESS" &&
      payment.order_id === orderId &&
      Math.round(Number(payment.payment_amount) * 100) / 100 === expectedAmount &&
      normalizedCurrency(payment.payment_currency) === expectedCurrency &&
      payment.is_captured !== false
    );
    if (!successfulPayment?.cf_payment_id) {
      throw new HttpsError("failed-precondition", "Cashfree has not confirmed a captured successful payment.");
    }

    const paymentId = String(successfulPayment.cf_payment_id);
    await db.runTransaction(async (transaction) => {
      const latestSnap = await transaction.get(orderRef);
      if (!latestSnap.exists) {
        throw new HttpsError("not-found", "The LIFORA order no longer exists.");
      }
      const latest = latestSnap.data() || {};
      if (latest.userId !== uid || latest.paymentMethod !== "cashfree") {
        throw new HttpsError("permission-denied", "The order owner or payment method changed.");
      }
      if (latest.gatewayVerified === true) {
        if (latest.gatewayOrderId === orderId && String(latest.gatewayPaymentId || "") === paymentId) {
          return;
        }
        throw new HttpsError("already-exists", "A different payment has already been recorded for this order.");
      }
      if (!["pending", "payment_failed"].includes(String(latest.status || "")) ||
          normalizeAmount(latest.amount) !== expectedAmount ||
          normalizedCurrency(latest.currency) !== expectedCurrency) {
        throw new HttpsError("aborted", "The LIFORA order changed during payment verification.");
      }

      transaction.update(orderRef, {
        status: "pending",
        fulfillmentStage: "pending_approval",
        transactionRef: paymentId.slice(0, 120),
        gatewayOrderId: orderId.slice(0, 120),
        gatewayPaymentId: paymentId.slice(0, 120),
        gatewayVerified: true,
        updatedAt: FieldValue.serverTimestamp()
      });
    });

    return {
      verified: true,
      orderStatus,
      orderId,
      paymentId
    };
  }
);
