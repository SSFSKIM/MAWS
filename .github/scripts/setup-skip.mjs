// The declared apt packages a GitHub-hosted Linux job that renders nothing leaves out (.github/actions/setup's
// `renders: 'false'`): every name in ci-kit.yml's setup.apt but those the job keeps (the composite passes its `apt`
// input), as the `apt:<name>` words ci-kit setup's skip input reads. The composite runs it before the install, so it
// reads the list without a YAML library; a list it cannot read fails the job, never a silent install of all of it.
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// setup.apt as ci-kit.yml writes it: one flow sequence of bare Debian package names, over as many lines as it takes.
export function declaredApt(config) {
  const names = /^ {2}apt: \[([^\]]*)\]/m.exec(config)?.[1].split(',').map((name) => name.trim()).filter(Boolean) ?? [];
  if (!names.length || names.some((name) => !/^[a-z0-9][a-z0-9+.-]+$/.test(name))) {
    throw new Error("setup-skip: ci-kit.yml's setup.apt is not one flow sequence of package names ([a, b, …]); read it here as it is written now");
  }
  return names;
}

export const renderFreeSkip = (config, keep) => declaredApt(config).filter((name) => !keep.includes(name)).map((name) => `apt:${name}`);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${renderFreeSkip(readFileSync('.github/ci-kit.yml', 'utf8'), process.argv.slice(2)).join(' ')}\n`);
}
