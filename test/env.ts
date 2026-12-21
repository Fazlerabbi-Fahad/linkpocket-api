// Set before the app is imported; dotenv never overrides values that already exist.
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/unused-by-tests";
process.env.JWT_SECRET = "test-only-secret-that-is-long-enough-0123456789";
process.env.CLIENT_URL = "http://localhost:3000";
process.env.PORT = "4000";
process.env.SUPER_ADMIN_EMAILS = "boss@example.com, Second@Example.com";
// Supertest connects from loopback, so X-Forwarded-For is honoured in tests.
process.env.TRUST_PROXY = "loopback";
process.env.EXTENSION_ORIGINS = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

// Fake values: calls to Paddle are mocked; only signatures are computed for real.
process.env.PADDLE_ENV = "sandbox";
process.env.PADDLE_API_KEY = "pdl_sdbx_apikey_fake";
process.env.PADDLE_WEBHOOK_SECRET = "pdl_ntfset_fake_secret";
process.env.PADDLE_PRICE_PRO_MONTHLY = "pri_pro_month";
process.env.PADDLE_PRICE_PRO_YEARLY = "pri_pro_year";
process.env.PADDLE_PRICE_TEAM_MONTHLY = "pri_team_month";
process.env.PADDLE_PRICE_TEAM_YEARLY = "pri_team_year";
