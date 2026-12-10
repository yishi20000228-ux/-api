import http from "k6/http";
import { check } from "k6";
import { Counter, Rate } from "k6/metrics";

const accepted = new Counter("api_hub_accepted_requests");
const rejected = new Counter("api_hub_admission_rejections");
const unexpectedStatus = new Rate("api_hub_unexpected_status_rate");

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.max(1, Math.floor(parsed)) : fallback;
}

const rate = positiveInteger(__ENV.RATE, 2);
const duration = __ENV.DURATION || "30s";
const preAllocatedVUs = positiveInteger(__ENV.PREALLOCATED_VUS, 4);
const maxVUs = Math.max(preAllocatedVUs, positiveInteger(__ENV.MAX_VUS, 20));
const maxTokens = positiveInteger(__ENV.MAX_TOKENS, 32);

export const options = {
  scenarios: {
    open_loop: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs,
      maxVUs,
      gracefulStop: "30s",
    },
  },
  thresholds: {
    api_hub_unexpected_status_rate: ["rate<0.01"],
    dropped_iterations: ["count==0"],
  },
};

const baseUrl = (__ENV.BASE_URL || "http://127.0.0.1:4010/v1").replace(/\/+$/, "");
const apiKey = __ENV.API_KEY || "";
const model = __ENV.MODEL || "";
if (!apiKey) {
  throw new Error("Set API_KEY to your API_HUB_KEY before running the load test.");
}
if (!model) {
  throw new Error("Set MODEL to a configured API Hub model alias.");
}

export default function () {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (__ENV.MEMORY_RECALL !== "true") {
    headers["X-Memory-Recall"] = "false";
  }

  const payload = {
    model,
    messages: [
      {
        role: "user",
        content: __ENV.PROMPT || "Reply in one short sentence: why measure API latency?",
      },
    ],
    max_tokens: maxTokens,
    temperature: 0,
    stream: false,
  };

  const response = http.post(
    `${baseUrl}/chat/completions`,
    JSON.stringify(payload),
    {
      headers,
      timeout: __ENV.TIMEOUT || "300s",
      tags: { endpoint: "chat_completions" },
    },
  );

  if (response.status === 200) {
    accepted.add(1);
  } else if (response.status === 429) {
    // 429 is expected when measuring the gateway's configured admission limit.
    rejected.add(1);
  }

  const expected = response.status === 200 || response.status === 429;
  unexpectedStatus.add(!expected);
  check(response, {
    "gateway returns success or expected admission rejection": (res) =>
      res.status === 200 || res.status === 429,
  });
}
