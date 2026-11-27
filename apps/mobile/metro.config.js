// Monorepo resolution (watchFolders, node_modules paths) is configured automatically
// by expo/metro-config since SDK 52 — do not add it manually.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Drizzle migrations are bundled as .sql files (inlined by babel-plugin-inline-import).
config.resolver.sourceExts.push('sql');

module.exports = config;
