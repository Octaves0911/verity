/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The engine is shipped as TypeScript source; let Next compile it.
  transpilePackages: ['@verity/core'],
};

export default nextConfig;
