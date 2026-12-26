// Reserves a command name from AGENTS.md until the feature that implements it is merged.
// It fails on purpose: a command that does nothing must never look like a passing check.
const [command, feature] = process.argv.slice(2);

console.error(`«${command}» todavía no existe: lo implementa ${feature} (docs/plan.md).`);
process.exit(1);
