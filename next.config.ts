import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pasta .next/standalone com só o necessário para rodar (usada pelo Dockerfile)
  output: "standalone",
  // endereços antigos da Caderneta em PHP (favoritos do navegador)
  async redirects() {
    return [
      { source: "/cliente/:id", destination: "/clientes/:id", permanent: true },
      { source: "/relatorio", destination: "/relatorios", permanent: true },
    ];
  },
  experimental: {
    agentFeedback: true,
    // foto/PDF da nota vai junto no formulário (até 4 MB; o padrão é 1 MB)
    serverActions: {
      bodySizeLimit: "5mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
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
