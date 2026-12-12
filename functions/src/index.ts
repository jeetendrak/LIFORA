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


type CreateCashfreeOrderInput = {
  orderId?: string;
  firestoreOrderId?: string;
  productId?: string;
  patientId?: string;
};

export const createCashfreeOrder = onCall(
  {
    region: "asia-south1",
    secrets: [cashfreeAppId, cashfreeSecretKey, cashfreeEnvironment],
    timeoutSeconds: 30,
    memory: "256MiB"
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Please sign in before starting checkout.");
    }
    if (request.auth.token.email_verified !== true) {
      throw new HttpsError("permission-denied", "Please verify your email before starting checkout.");
    }

    const uid = request.auth.uid;
    const input = request.data as CreateCashfreeOrderInput;
    const firestoreOrderId = String(input?.firestoreOrderId || "").trim();
    const requestedOrderId = String(input?.orderId || "").trim();
    const productId = String(input?.productId || "").trim();
    const patientId = String(input?.patientId || "").trim();

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(firestoreOrderId) ||
        !/^[a-zA-Z0-9_-]{3,50}$/.test(requestedOrderId) ||
        !requestedOrderId.startsWith(`cf_${firestoreOrderId}_`) ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(productId) ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(patientId)) {
      throw new HttpsError("invalid-argument", "The checkout request contains invalid identifiers.");
    }

    const [orderSnap, productSnap, patientSnap] = await Promise.all([
      db.collection("orders").doc(firestoreOrderId).get(),
      db.collection("products").doc(productId).get(),
      db.collection("patients").doc(patientId).get()
    ]);
    if (!orderSnap.exists || !productSnap.exists || !patientSnap.exists) {
      throw new HttpsError("not-found", "The order, product, or patient profile could not be found.");
    }

    const order = orderSnap.data() || {};
    const product = productSnap.data() || {};
    const patient = patientSnap.data() || {};
    if (order.userId !== uid || order.paymentMethod !== "cashfree" ||
        order.patientId !== patientId || order.productId !== productId ||
        !["pending", "payment_failed"].includes(String(order.status || ""))) {
      throw new HttpsError("permission-denied", "The LIFORA order does not belong to this checkout request.");
    }
    if (patient.ownerId !== uid) {
      throw new HttpsError("permission-denied", "You are not authorized to pay for this patient profile.");
    }
    if (product.active === false || product.legacyOnly === true || product.cardType === "find_owner_tag") {
      throw new HttpsError("failed-precondition", "This product is not available for online checkout.");
    }

    const patientCategory = String(patient.profileCategory || "adult");
    const compatible = product.compatibleProfileCategories;
    if (Array.isArray(compatible) && compatible.length > 0 &&
        !compatible.includes("all") && !compatible.includes(patientCategory)) {
      throw new HttpsError("failed-precondition", "This product is not compatible with the selected profile.");
    }

    const amount = normalizeAmount(product.price);
    const currency = normalizedCurrency(product.currency || "INR");
    if (normalizeAmount(order.amount) !== amount ||
        normalizedCurrency(order.currency) !== currency) {
      throw new HttpsError("failed-precondition", "The LIFORA order amount does not match the current product price.");
    }

    const orderRef = db.collection("orders").doc(firestoreOrderId);
    const reservedOrderId = await db.runTransaction(async (transaction) => {
      const latestSnap = await transaction.get(orderRef);
      if (!latestSnap.exists) {
        throw new HttpsError("not-found", "The LIFORA order no longer exists.");
      }
      const latest = latestSnap.data() || {};
      if (latest.userId !== uid || latest.paymentMethod !== "cashfree" ||
          latest.patientId !== patientId || latest.productId !== productId ||
          !["pending", "payment_failed"].includes(String(latest.status || "")) ||
          normalizeAmount(latest.amount) !== amount ||
          normalizedCurrency(latest.currency) !== currency) {
        throw new HttpsError("aborted", "The LIFORA order changed before checkout could be reserved.");
      }
      if (latest.gatewayVerified === true) {
        throw new HttpsError("already-exists", "This LIFORA order already has a verified payment.");
      }
      const existingGatewayOrderId = String(latest.gatewayOrderId || "").trim();
      if (existingGatewayOrderId) {
        if (!CASHFREE_ORDER_ID_PATTERN.test(existingGatewayOrderId) ||
            !existingGatewayOrderId.startsWith(`cf_${firestoreOrderId}_`)) {
          throw new HttpsError("failed-precondition", "The stored Cashfree order reference is invalid.");
        }
        return existingGatewayOrderId;
      }
      transaction.update(orderRef, {
        gatewayOrderId: requestedOrderId,
        updatedAt: FieldValue.serverTimestamp()
      });
      return requestedOrderId;
    });

    const appId = cashfreeAppId.value().trim();
    const secretKey = cashfreeSecretKey.value().trim();
    const environment = cashfreeEnvironment.value().trim().toLowerCase() === "production"
      ? "production"
      : "sandbox";
    if (!appId || !secretKey) {
      throw new HttpsError("failed-precondition", "Cashfree server credentials are not configured.");
    }

    const customerId = uid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 50) || "lifora_user";
    const phoneDigits = String(patient.mobileNumber || patient.guardianPhone ||
      (Array.isArray(patient.emergencyContacts) ? patient.emergencyContacts[0]?.phone : "") || "")
      .replace(/\D/g, "").slice(-10);
    const customerPhone = phoneDigits.length === 10 ? phoneDigits : "9999999999";
    const baseUrl = getCashfreeBaseUrl(environment);

    const cashfreeResponse = await fetch(`${baseUrl}/orders`, {
      method: "POST",
      headers: {
        "x-client-id": appId,
        "x-client-secret": secretKey,
        "x-api-version": CASHFREE_API_VERSION,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        order_id: reservedOrderId,
        order_amount: amount,
        order_currency: currency,
        customer_details: {
          customer_id: customerId,
          customer_email: String(order.customerEmail || request.auth.token.email || "patient@lifora-care.in").slice(0, 120),
          customer_phone: customerPhone,
          customer_name: String(patient.fullName || order.customerName || "LIFORA Customer").slice(0, 80)
        },
        order_meta: {
          return_url: `https://lifora-mu.vercel.app/dashboard?cashfree_order_id={order_id}`
        },
        order_note: `${String(product.name || "LIFORA Health ID").slice(0, 120)} (${patientId.slice(0, 50)})`
      })
    });

    const body = await cashfreeResponse.json().catch(() => ({})) as {
      order_id?: string;
      cf_order_id?: string | number;
      payment_session_id?: string;
      message?: string;
    };
    if (!cashfreeResponse.ok || !body.payment_session_id || body.order_id !== reservedOrderId) {
      throw new HttpsError("unavailable", body.message || "Cashfree could not create the checkout session.");
    }

    return {
      orderId: body.order_id,
      cfOrderId: body.cf_order_id ? String(body.cf_order_id) : "",
      paymentSessionId: body.payment_session_id,
      environment,
      amount,
      currency,
      productId,
      productName: String(product.name || ""),
      productType: String(product.cardType || ""),
      profileCategory: patientCategory,
      productPrice: amount
    };
  }
);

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
    if (request.auth.token.email_verified !== true) {
      throw new HttpsError("permission-denied", "Please verify your email before verifying payment.");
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
    if (order.userId !== uid || order.paymentMethod !== "cashfree" ||
        order.gatewayOrderId !== orderId) {
      throw new HttpsError("permission-denied", "You are not allowed to verify this order.");
    }
    const [patientSnap, productSnap] = await Promise.all([
      db.collection("patients").doc(String(order.patientId || "")).get(),
      db.collection("products").doc(String(order.productId || "")).get()
    ]);
    if (!patientSnap.exists || !productSnap.exists ||
        patientSnap.data()?.ownerId !== uid) {
      throw new HttpsError("permission-denied", "The patient or product association for this order is invalid.");
    }
    const currentProduct = productSnap.data() || {};
    if (normalizeAmount(currentProduct.price) !== normalizeAmount(order.amount) ||
        normalizedCurrency(currentProduct.currency || "INR") !== normalizedCurrency(order.currency)) {
      throw new HttpsError("failed-precondition", "The product price or currency no longer matches this order.");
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
      payment.is_captured === true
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
      if (latest.gatewayOrderId !== orderId) {
        throw new HttpsError("aborted", "The stored Cashfree order reference changed during verification.");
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
