import { mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function writeNewDirectory(directory: string, files: Readonly<Record<string, string>>) {
  await mkdir(dirname(directory), { recursive: true });
  try {
    await mkdir(directory);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error('Output already exists. Choose a new directory: ' + directory);
    }
    throw error;
  }
  const created: string[] = [];
  const parents = new Set<string>();
  try {
    for (const [file, contents] of Object.entries(files)) {
      const path = join(directory, file);
      const parent = dirname(path);
      if (parent !== directory) {
        await mkdir(parent, { recursive: true });
        parents.add(parent);
      }
      const handle = await open(path, 'wx');
      created.push(path);
      try {
        await handle.writeFile(contents);
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(created.map(path => unlink(path)));
    for (const parent of [...parents].sort((a, b) => b.length - a.length)) await rmdir(parent).catch(() => undefined);
    await rmdir(directory).catch(() => undefined);
    throw error;
  }
}
