import { runSmokeCli } from './wsSmoke';

/** Entry point only, so `wsSmoke.ts` stays free of side effects when imported. */
process.exitCode = await runSmokeCli(process.argv.slice(2), process.env, {
  stdout: line => process.stdout.write(`${line}\n`),
  stderr: line => process.stderr.write(`${line}\n`),
});
