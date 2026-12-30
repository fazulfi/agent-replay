# Open the Agent Replay timeline

Call the Agent Replay MCP tool `replay_open` with no arguments for a
project-local install. If the plugin is installed globally, pass the current
absolute workspace path as the `workspace` argument.

If the call succeeds, tell the user:

1. Agent Replay is running locally.
2. Press `Ctrl+T` to open the Step Code Browser panel.
3. Open the returned local URL.
4. Enter the returned one-time code if the page requests it.

Do not claim that `Ctrl+T` or the Browser panel was triggered automatically. If
`replay_open` fails, report the exact error and do not attempt a network or
cloud workaround. Do not call `replay_restore` from this command.
