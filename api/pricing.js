// Vercel Serverless Function - Lưu & Đồng bộ cấu hình giá bán toàn cầu (Admin -> Storefront)
// Khi cấu hình GITHUB_TOKEN trên Vercel Environment Variables, mọi thay đổi giá ở Admin
// sẽ tự động cập nhật file pricing-config.json trên GitHub để đồng bộ tức thì tới mọi thiết bị.

const fs = require("fs");
const path = require("path");
const { verifySessionToken } = require("./admin-auth");

const GITHUB_REPO = process.env.GITHUB_REPO || "mt11022009mt-lab/shopbybrays";
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";
const CONFIG_FILE_PATH = "pricing-config.json";

const DEFAULT_CONFIG = {
  settings: {
    marginType: "fixed",
    marginValue: 15000
  },
  customPrices: {},
  updatedAt: null
};

function readBundledConfig() {
  try {
    const filePath = path.join(__dirname, "..", CONFIG_FILE_PATH);
    const raw = fs.readFileSync(filePath, "utf8");
    return normalizeConfig(JSON.parse(raw));
  } catch (e) {
    return { ...DEFAULT_CONFIG, settings: { ...DEFAULT_CONFIG.settings }, customPrices: {} };
  }
}

function normalizeConfig(input) {
  const src = input && typeof input === "object" ? input : {};
  const rawSettings = src.settings && typeof src.settings === "object" ? src.settings : {};
  const marginType = rawSettings.marginType === "percent" ? "percent" : "fixed";
  const parsedMargin = Number(rawSettings.marginValue);
  const marginValue = Number.isFinite(parsedMargin) && parsedMargin >= 0 ? parsedMargin : 15000;

  const customPrices = {};
  if (src.customPrices && typeof src.customPrices === "object" && !Array.isArray(src.customPrices)) {
    for (const [k, v] of Object.entries(src.customPrices)) {
      const key = String(k).trim();
      const val = Number(v);
      if (key && key.length <= 64 && Number.isFinite(val) && val >= 0) {
        customPrices[key] = val;
      }
    }
  }

  return {
    settings: { marginType, marginValue },
    customPrices,
    updatedAt: src.updatedAt || null
  };
}

async function fetchCloudConfigFromGitHub(token) {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${CONFIG_FILE_PATH}?ref=${encodeURIComponent(GITHUB_BRANCH)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "BR34-Store-Pricing-Sync"
    },
    cache: "no-store"
  });
  if (!res.ok) {
    throw new Error(`GitHub read failed: ${res.status}`);
  }
  const meta = await res.json();
  const decoded = Buffer.from(meta.content || "", "base64").toString("utf8");
  return {
    sha: meta.sha,
    config: normalizeConfig(JSON.parse(decoded))
  };
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const ghToken = (process.env.GITHUB_TOKEN || "").trim();
  const cloudWritable = Boolean(ghToken);

  if (req.method === "GET") {
    const noCache = req.query && (req.query.nocache === "1" || req.query.t);
    res.setHeader(
      "Cache-Control",
      noCache ? "no-store" : "public, s-maxage=10, stale-while-revalidate=20"
    );

    if (cloudWritable) {
      try {
        const { config } = await fetchCloudConfigFromGitHub(ghToken);
        return res.status(200).json({ ...config, cloudWritable: true });
      } catch (err) {
        console.warn("[API Pricing] GitHub read fallback:", err.message);
      }
    }

    const fallback = readBundledConfig();
    return res.status(200).json({ ...fallback, cloudWritable });
  }

  if (req.method === "POST") {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const session = verifySessionToken(token);

    if (!session) {
      return res.status(401).json({
        success: false,
        error: "Phiên đăng nhập Admin không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại!"
      });
    }

    const body = req.body || {};
    const nextConfig = normalizeConfig({
      settings: body.settings,
      customPrices: body.customPrices,
      updatedAt: new Date().toISOString()
    });

    if (!cloudWritable) {
      return res.status(200).json({
        success: true,
        persistedToCloud: false,
        cloudWritable: false,
        config: nextConfig,
        message: "Đã lưu trên trình duyệt này. Để tự đồng bộ sang máy khách khác, hãy thêm biến GITHUB_TOKEN trên Vercel."
      });
    }

    try {
      let existingSha = undefined;
      try {
        const current = await fetchCloudConfigFromGitHub(ghToken);
        existingSha = current.sha;
      } catch (e) {
        // File might not exist yet in branch
      }

      const contentBase64 = Buffer.from(JSON.stringify(nextConfig, null, 2) + "\n", "utf8").toString("base64");
      const putUrl = `https://api.github.com/repos/${GITHUB_REPO}/contents/${CONFIG_FILE_PATH}`;
      const putRes = await fetch(putUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "BR34-Store-Pricing-Sync"
        },
        body: JSON.stringify({
          message: `chore(pricing): cap nhat bang gia boi ${session.email}`,
          content: contentBase64,
          branch: GITHUB_BRANCH,
          ...(existingSha ? { sha: existingSha } : {})
        })
      });

      if (!putRes.ok) {
        const errText = await putRes.text();
        throw new Error(`GitHub API ${putRes.status}: ${errText}`);
      }

      return res.status(200).json({
        success: true,
        persistedToCloud: true,
        cloudWritable: true,
        config: nextConfig,
        message: "Đã lưu & đồng bộ bảng giá lên Web cho toàn bộ khách hàng!"
      });
    } catch (err) {
      console.error("[API Pricing] Cloud save error:", err);
      return res.status(502).json({
        success: false,
        persistedToCloud: false,
        cloudWritable: true,
        error: "Không thể ghi cấu hình giá lên GitHub: " + err.message
      });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
};
