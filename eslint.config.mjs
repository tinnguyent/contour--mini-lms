import nextConfig from "eslint-config-next";

const config = [
  {
    ignores: [".next/**", "out/**", "coverage/**", "node_modules/**"],
  },
  ...nextConfig,
];

export default config;
