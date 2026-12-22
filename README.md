# Penguin shell

A browser game for learning Linux commands, from `ls` to `awk` pipelines and scripts.
Type real commands into a simulated terminal and help a penguin hop across the ice.

- 140 challenges in 19 chapters, basic to advanced
- Over 100 commands, with working `nano`, `vi` and `less` screens, and pretend users, services, jobs, network and server
- Solved commands come back for review from memory: after 10 minutes, then 1, 3, 7, 16 and 35 days
- A cheat sheet of the commands you have solved, and a searchable command list
- Nothing you type can touch your real files

## Play

Download this repository and open `index.html` in a browser. There is nothing to install.
Progress is saved in your own browser.

## Add a challenge

Copy a block in `levels.js` or `levels-more.js`, give it a new `id`, and change the task, files and answer.

## Run the tests

Needs Node 22 or newer, and bash:

    node --test test/*.test.js

The simulated commands are compared with the real bash on your computer.
# Penguin-shell
# Penguin-shell
# Penguin-shell
