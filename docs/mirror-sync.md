# Local mirror sync

MeetHint indexes files on this device. It does not fetch Git remotes, read SSH keys, or store tokens. A separate script updates a folder you already cloned. MeetHint only reads that folder afterward.

## One-time setup

1. Clone the repository with your own Git, so your existing SSH key or credential helper is what Git uses.

   ```bash
   git clone git@github.com:owner/repo.git ~/mirrors/repo
   ```

2. In MeetHint, add that folder to a Knowledge Space and turn on the file watcher in session settings. The watcher re-indexes only the files whose size or modified time changed.

3. Start the mirror process from the MeetHint repo:

   ```bash
   node scripts/mirror-sync.mjs --folder ~/mirrors/repo
   ```

   The default schedule is every 30 minutes. `--interval 15` changes the minutes. `--once` fetches one time and exits, which is what a crontab should call:

   ```cron
   */30 * * * * node /path/to/group-copilot/scripts/mirror-sync.mjs --folder /Users/you/mirrors/repo --once
   ```

   The long-running process is the one that also watches the folder. Cron only fetches.

## What runs in the background

Each pass runs `git fetch --prune` and then `git pull --ff-only` in the mirror. Git uses the credentials it already has. The script sets `GIT_TERMINAL_PROMPT=0`, so a missing key fails the fetch instead of asking for a password. A pull that is not a fast-forward is left untouched. Nothing is force-updated.

After each attempt the script writes `meethint/commit-messages.md` from local `git log` (the latest 200 commits: short id, date, subject, body, and paths). A refused pull still leaves that file, because the history already on disk does not need the network. The path is listed in `.git/info/exclude`, so Git will not ask you to commit it. MeetHint indexes it as an ordinary markdown file. Commit messages are then searchable next to the code. Author names and email addresses are not included.

The process watches the working tree with Node's recursive file watcher. It ignores `.git` and the generated commit file. When other files change, it prints their paths. It does not index them itself. MeetHint's watcher, already pointed at the same folder, reads those files and re-indexes only the ones that changed.

MeetHint never sees the remote URL's credentials. If the fetch fails, the files already indexed stay as they were.
