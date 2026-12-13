import type { NextConfig } from "next";

// 서버 없이 도는 데모: 데이터는 방문자 브라우저(localStorage)에만 있다. Vercel 에 그대로 올린다.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
