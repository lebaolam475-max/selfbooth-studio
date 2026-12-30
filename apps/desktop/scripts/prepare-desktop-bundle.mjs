import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const desktopDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(desktopDir, '../..');
const stageDir = path.join(desktopDir, 'stage-backend');
const rootNodeModules = path.join(rootDir, 'node_modules');

function rmrf(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function copyDir(src, dst) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing build directory: ${src}. Run "npm run build" first.`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true });
}

function resolvePackageDir(pkgName, fromDir) {
  const candidates = [];
  if (fromDir) {
    candidates.push(path.join(fromDir, 'node_modules', pkgName));
  }
  candidates.push(path.join(rootDir, 'apps', 'backend', 'node_modules', pkgName));
  candidates.push(path.join(rootNodeModules, pkgName));

  for (const cand of candidates) {
    if (fs.existsSync(path.join(cand, 'package.json'))) {
      return cand;
    }
  }
  return null;
}

/**
 * Recursively copies all production + optional dependencies of @selfbooth/backend
 * (including native prebuilds like @img/sharp-win32-x64) from local node_modules.
 */
function copyBackendProdDependencies() {
  const backendPkg = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'apps', 'backend', 'package.json'), 'utf-8')
  );
  const stageNodeModules = path.join(stageDir, 'node_modules');
  fs.mkdirSync(stageNodeModules, { recursive: true });

  const visited = new Set();
  const queue = [];

  for (const [dep] of Object.entries(backendPkg.dependencies || {})) {
    if (dep.startsWith('@selfbooth/')) continue;
    queue.push({ name: dep, fromDir: path.join(rootDir, 'apps', 'backend') });
  }

  while (queue.length > 0) {
    const { name, fromDir } = queue.shift();
    const resolvedDir = resolvePackageDir(name, fromDir);
    if (!resolvedDir) {
      // Optional platform-specific deps (e.g. linux/darwin sharp prebuilds) won't exist on Windows
      continue;
    }

    const realDir = fs.realpathSync(resolvedDir);
    const visitKey = `${name}::${realDir}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const destDir = path.join(stageNodeModules, name);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(path.dirname(destDir), { recursive: true });
      fs.cpSync(realDir, destDir, {
        recursive: true,
        dereference: true,
        filter: (srcPath) => {
          const base = path.basename(srcPath);
          // Skip nested node_modules (handled via queue) and irrelevant docs/tests
          if (srcPath !== realDir && base === 'node_modules') return false;
          return true;
        },
      });
    }

    // Handle nested node_modules if a package has its own version of a sub-dep
    const nestedNm = path.join(realDir, 'node_modules');
    if (fs.existsSync(nestedNm)) {
      fs.cpSync(nestedNm, path.join(destDir, 'node_modules'), {
        recursive: true,
        dereference: true,
      });
    }

    const pkgJson = JSON.parse(fs.readFileSync(path.join(realDir, 'package.json'), 'utf-8'));
    const nextDeps = {
      ...(pkgJson.dependencies || {}),
      ...(pkgJson.optionalDependencies || {}),
    };
    for (const nextName of Object.keys(nextDeps)) {
      if (nextName.startsWith('@selfbooth/')) continue;
      // Skip non-Windows sharp prebuilds to keep installer lean
      if (
        nextName.startsWith('@img/sharp-') &&
        !nextName.includes('win32-x64') &&
        !nextName.includes('libvips-win32-x64')
      ) {
        continue;
      }
      queue.push({ name: nextName, fromDir: realDir });
    }
  }

  return visited.size;
}

function main() {
  console.log('1/4 Cleaning staging directory...');
  rmrf(stageDir);
  fs.mkdirSync(stageDir, { recursive: true });

  console.log('2/4 Compiling @selfbooth/backend TypeScript to ESM JS...');
  const tscBin = path.join(rootNodeModules, 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tscBin, '-p', path.join(desktopDir, 'tsconfig.backend.json')], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  // Copy schema.sql next to compiled connection.js
  fs.copyFileSync(
    path.join(rootDir, 'apps', 'backend', 'src', 'db', 'schema.sql'),
    path.join(stageDir, 'apps', 'backend', 'dist', 'db', 'schema.sql')
  );

  // Copy backend package.json so Node treats .js files as ESM ("type": "module")
  fs.copyFileSync(
    path.join(rootDir, 'apps', 'backend', 'package.json'),
    path.join(stageDir, 'apps', 'backend', 'package.json')
  );

  console.log('3/4 Copying built web bundles (admin-web, customer-web, booth-desktop)...');
  copyDir(
    path.join(rootDir, 'apps', 'admin-web', 'dist'),
    path.join(stageDir, 'apps', 'admin-web', 'dist')
  );
  copyDir(
    path.join(rootDir, 'apps', 'customer-web', 'dist'),
    path.join(stageDir, 'apps', 'customer-web', 'dist')
  );
  copyDir(
    path.join(rootDir, 'apps', 'booth-desktop', 'dist'),
    path.join(stageDir, 'apps', 'booth-desktop', 'dist')
  );

  console.log('4/4 Copying backend production node_modules (including sharp native binaries)...');
  const copiedCount = copyBackendProdDependencies();
  console.log(`Desktop backend bundle staged at ${stageDir} (${copiedCount} packages copied).`);
}

main();
