if (!(process.env.npm_config_user_agent ?? "").startsWith("pnpm/")) {
  process.stderr.write("Use pnpm to install this workspace. Example: npx --yes pnpm@10.26.1 install\n");
  process.exit(1);
}
