// fd-hook: invoked by Claude Code hooks. M0 placeholder: drain stdin and exit 0.
// M2 adds the POST of the hook payload to the daemon. It must always exit 0 and never block.
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
process.stdin.on('error', () => process.exit(0));
