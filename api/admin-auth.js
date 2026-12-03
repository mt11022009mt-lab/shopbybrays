// Vercel Serverless Function - Xác thực đăng nhập Admin an toàn trên Server
// Chỉ dùng Tài khoản & Mật khẩu Admin (đã gỡ bỏ hoàn toàn xác thực khóa USB).
// Hỗ trợ tùy biến mật khẩu qua biến môi trường Vercel ADMIN_PASSWORD.

const crypto = require("crypto");

const ALLOWED_EMAILS = [
  "mt11022009mt@gmail.com",
  "admin@shopbybrays.com",
  "mt11022009mt",
  "admin"
];

const HASH_SALT = "br34_admin_salt_2026";
const DEFAULT_PASSWORD_HASHES = [
  "ebd783c6ab34becce11851dea872a418ebee1767842ff165e688fa8f8eca7029",
  "a69ac51162d9c5148161c4aeadc3769cc6916132c04bce5e378d464bb6b22687",
  "1934f131bcc8c5c0c6cb0467bc9952b64af617727a62de7189dfbddcad134aab"
];

const JWT_SECRET = process.env.JWT_SECRET || "br34_smm_panel_secure_key_2026_super_secret";

function hashPassword(pw) {
  return crypto.createHash("sha256").update(`${HASH_SALT}:${pw}`).digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function createSessionToken(email) {
  const payload = {
    email,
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

    // Kiểm tra tính hợp lệ của phiên đăng nhập hiện tại
    if (action === "verify") {
      const authHeader = req.headers.authorization || "";
      const rawToken = bodyToken || (authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "");
      const payload = verifySessionToken(rawToken);
      if (!payload) {
        return res.status(401).json({ success: false, error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." });
      }
      return res.status(200).json({ success: true, email: payload.email, role: payload.role });
    }

    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanPass = (password || "").trim();

    if (!cleanEmail || !cleanPass) {
      return res.status(400).json({ error: "Vui lòng nhập đầy đủ Tài khoản / Email và Mật khẩu!" });
    }

    const isEmailValid = ALLOWED_EMAILS.includes(cleanEmail) || cleanEmail.includes("mt11022009mt");
    const candidateHash = hashPassword(cleanPass);

    let isPassValid = false;
    const envPass = (process.env.ADMIN_PASSWORD || "").trim();
    if (envPass) {
      isPassValid = safeEqualHex(candidateHash, hashPassword(envPass));
    } else {
      isPassValid = DEFAULT_PASSWORD_HASHES.some((h) => safeEqualHex(candidateHash, h));
    }

    if (isEmailValid && isPassValid) {
      const normalizedEmail = cleanEmail.includes("@") ? cleanEmail : "mt11022009mt@gmail.com";
      const token = createSessionToken(normalizedEmail);
      return res.status(200).json({
        success: true,
        token,
        email: normalizedEmail,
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
