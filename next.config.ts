import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      {
        source: "/trends",
        destination: "/trending",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
