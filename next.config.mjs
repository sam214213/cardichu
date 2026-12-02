/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The Docker image runs the self-contained server (.next/standalone); EC2 keeps using `next start`.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' } : {}),
  // The app never uses next/image, so switch the /_next/image optimizer off. That endpoint carries several
  // Next.js 14 advisories (including unauthenticated RCE via AVIF/SVG processing, GHSA-2xp9-vwfh-vxw4 and
  // GHSA-2464-fhr4-w9xw) that are only fixed in Next 15.5+. Remove once Next is upgraded.
  images: { unoptimized: true },
  experimental: { serverComponentsExternalPackages: ['pg', 'bcryptjs'] },
  webpack: (config) => {
    // konva's Node entry optionally requires the native 'canvas' package; we only render Konva in the browser
    config.resolve.alias = { ...(config.resolve.alias || {}), canvas: false };
    return config;
  },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
      ],
    }];
  },
};
export default nextConfig;
