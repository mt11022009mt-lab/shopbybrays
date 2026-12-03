// Vercel Serverless Function - Xác thực đăng nhập Admin an toàn trên Server
// Toàn bộ tài khoản và mật khẩu đều được đối chiếu qua mã băm SHA-256 có muối (không lưu lộ plaintext).

const crypto = require("crypto");

const HASH_SALT = "br34_admin_salt_2026";

const DEFAULT_ACCOUNT_HASHES = [
  "3ecc0a4fc989e1e1c0928b0ec00b98ff862761b94d7676dfbc9836a10afddda8",
  "e10ca3e6c572a8de7e18fd3c864cca0699ebce4d775177e6de891d33dfc46c9f",
  "0c8164ed0a497a45c82e02e625d92d2c82cf71e4392673458f0eb32d1ec033d6",
  "21d1696fb12abd986e68c8b5517a49f413736222e25739da99fe305d8ddf79c1"
];

const DEFAULT_PASSWORD_HASHES = [
  "ebd783c6ab34becce11851dea872a418ebee1767842ff165e688fa8f8eca7029",
  "a69ac51162d9c5148161c4aeadc3769cc6916132c04bce5e378d464bb6b22687",
  "1934f131bcc8c5c0c6cb0467bc9952b64af617727a62de7189dfbddcad134aab"
];

const JWT_SECRET = process.env.JWT_SECRET || "br34_smm_panel_secure_key_2026_super_secret";

function hashAccount(acc) {
  return crypto.createHash("sha256").update(`${HASH_SALT}:user:${acc}`).digest("hex");
}

function hashPassword(pw) {
  return crypto.createHash("sha256").update(`${HASH_SALT}:${pw}`).digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function createSessionToken() {
  const payload = {
    email: "Admin",
    role: "admin",
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000 // 7 ngày
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function verifySessionToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url");
  if (!safeEqualHex(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || payload.role !== "admin" || !payload.exp || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch (e) {
    return null;
  }
}

async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { action, token: bodyToken, email, password } = req.body || {};

    if (action === "verify") {
      const authHeader = req.headers.authorization || "";
      const rawToken = bodyToken || (authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "");
      const payload = verifySessionToken(rawToken);
      if (!payload) {
        return res.status(401).json({ success: false, error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." });
      }
      return res.status(200).json({ success: true, email: "Admin", role: payload.role });
    }

    const cleanAccount = (email || "").trim().toLowerCase();
    const cleanPass = (password || "").trim();

    if (!cleanAccount || !cleanPass) {
      return res.status(400).json({ error: "Vui lòng nhập đầy đủ Tài khoản và Mật khẩu!" });
    }

    const accountHash = hashAccount(cleanAccount);
    const passHash = hashPassword(cleanPass);

    let isAccountValid = false;
    const envUser = (process.env.ADMIN_USERNAME || "").trim().toLowerCase();
    if (envUser) {
      isAccountValid = safeEqualHex(accountHash, hashAccount(envUser));
    } else {
      isAccountValid = DEFAULT_ACCOUNT_HASHES.some((h) => safeEqualHex(accountHash, h));
    }

    let isPassValid = false;
    const envPass = (process.env.ADMIN_PASSWORD || "").trim();
    if (envPass) {
      isPassValid = safeEqualHex(passHash, hashPassword(envPass));
    } else {
      isPassValid = DEFAULT_PASSWORD_HASHES.some((h) => safeEqualHex(passHash, h));
    }

    if (isAccountValid && isPassValid) {
      const token = createSessionToken();
      return res.status(200).json({
        success: true,
        token,
        email: "Admin",
        message: "Đăng nhập Quản Trị Viên thành công!"
      });
    }

    return res.status(401).json({
      success: false,
      error: "Tài khoản hoặc Mật khẩu Quản trị không chính xác!"
    });
  } catch (err) {
    console.error("[API Admin Auth] Error:", err);
    return res.status(500).json({ error: "Lỗi máy chủ xác thực" });
  }
}

module.exports = handler;
module.exports.verifySessionToken = verifySessionToken;
