# Chromium login test

Use a separate QA computer with MongoDB on loopback port 27017. Run `npm ci`, `npm run build` and `node tests/browser-lab.mjs`. The lab uses an isolated rashi_browser_lab database and http://127.0.0.1:5182. Never expose this port publicly. The CSV files inside release/browser-lab contain test passwords. Restrict access to test operators.

Install Python, Playwright, Chromium and psutil. Run `python tests/chromium-burst.py --group 0` for the first 20 accounts. Each session uses a fresh Chromium context and the actual sign-in form. The timer begins at the trusted click event and includes Web Crypto, API calls, role-specific content, fonts, images, finite animations and two animation frames. The test verifies response identities. A low-memory worker reports an incomplete run. Use --mobile for a separate mobile viewport test.

For a distributed run, provide each worker a private authenticated port forward from its own 127.0.0.1:5182 to the same QA server. Synchronize clocks. Give a worker only its matching group CSV in release/browser-lab. Use group numbers 0 through 499 once each, with independent worker capacity. Use --offset and --count to subdivide groups. Use the same future --start-ms UTC epoch millisecond timestamp for every worker, allowing time to prepare the login pages. A late worker aborts. Do not direct it at ngrok.

Collect only timing-*.json files from release/browser-lab/cashier-run on each worker from a single run into a fresh directory. Run `python tests/browser-results.py FOLDER`. It rejects partial or duplicate coverage, errors, times over 5,000 ms and non-overlapping waves. Check the click spread and clock synchronization before interpreting concurrency.


To request the full local test run python tests/chromium-burst.py --count 10000. The worker reserves memory for the operating system. It measures a partial local run if capacity is exhausted and returns an error. A synchronized worker aborts before clicks if it cannot load its complete group. Mobile results use a different directory and cannot be added to the desktop count. Place the synchronized results for a single full test under release/browser-lab/cashier-run for the production package check. A failed browser check prevents packaging with npm run release. Use python deploy/package.py --staging for internal review only.

## Coordinated worker run

The local rehearsal command is `python tests/grid.py --local-check`. This starts two subprocesses and three independent Chromium contexts per process on the same PC. This run never counts toward the full 10,000.

Use dedicated, authorized Linux workers with synchronized system clocks, Python 3.10+, Playwright, psutil and matching Chromium binaries. Install tests/chromium-burst.py as ~/crm-worker/chromium-burst.py on each worker. Configure key-based SSH aliases with verified host keys, remote forwarding to loopback only and port 5182 available locally on each worker. Keep GatewayPorts disabled. Benchmark capacity on each worker before assigning sessions. The coordinator must also have sufficient SSH client capacity.

Run `python tests/grid.py --hosts private-hosts.json` on the QA server. The JSON object maps each SSH alias to its session count and must total 10,000. The controller starts a private reverse SSH tunnel to the single QA server per worker. Test accounts are sent only to their assigned trusted worker over SSH standard input. The controller waits for every worker to be ready before sending one UTC timestamp. Workers return timings over SSH. Reject the run if worker clocks were not synchronized. Results are under release/browser-lab/grid in a unique run directory. Only results from the same full run can be used for release validation. No remote hosts are included in the package.
