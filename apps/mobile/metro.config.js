// Metro config for the npm-workspaces monorepo.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const sharedEntry = path.resolve(workspaceRoot, 'packages/shared/src/index.ts');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Resolve @tev/shared straight to its TypeScript source. Going through the
// node_modules junction breaks on Windows when the drive letter's case differs
// between the junction target (D:\) and the working directory (d:\).
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@tev/shared') return { type: 'sourceFile', filePath: sharedEntry };
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
