# Setting up JSearch (free plan)

JSearch is a job-search API sold through RapidAPI. It returns Google for Jobs results, which include employers Clearlist can't read on its own (iCIMS, Taleo, SuccessFactors) and jobs listed on LinkedIn and Indeed. Once it is set up, Clearlist runs 4 searches every morning:

- it keeps only jobs it can trace to the employer's own posting;
- it adds the boards it finds to the national pass.

The free plan allows 200 searches a month. Clearlist stops itself at 150, so you are never charged or cut off.

## 1. Create a RapidAPI account

1. Go to https://rapidapi.com and click **Sign Up**. Google, GitHub or an email address all work.
2. Confirm your email if RapidAPI asks you to.

## 2. Subscribe to the free JSearch plan

1. Open the JSearch pricing page: https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch/pricing
2. Under **Basic** ($0 a month: 200 requests a month, hard limit), click **Start Free Plan** (some pages say **Subscribe**).
3. No credit card is needed. If a page asks for a card, you are on a paid plan: go back and pick **Basic**.

"Hard limit" means that when the 200 are used up, RapidAPI just refuses more requests until the month resets. You are never billed for extra.

## 3. Copy your key

1. On the JSearch page, open the **Playground** (or **Endpoints**) tab.
2. In the code sample on the right, find the line `X-RapidAPI-Key: ...`. The long string of letters and numbers after it is your key.
3. Copy it.

Treat the key like a password. Don't paste it into chats, emails or any file inside the `clearlist` folder: that folder is a git repository.

## 4. Put the key on your PC

Clearlist reads the key from a file in its data folder, which is never committed and is not copied into backups.

1. Open PowerShell and run:

   ```powershell
   notepad C:\Users\<user>\clearlist-data\.env
   ```

   Notepad asks whether to create the file: click **Yes**.

2. Type `RAPIDAPI_KEY=` and paste your key straight after the `=` sign, all on one line, with no spaces, quotes or angle brackets:

   ```
   RAPIDAPI_KEY=<your key>
   ```

3. Save and close Notepad. Make sure the file is named `.env` and not `.env.txt`. Run `dir C:\Users\<user>\clearlist-data\.env` in PowerShell to check.

**The other option:** set the key as an environment variable for your Windows account. Clearlist checks this first.

```powershell
[Environment]::SetEnvironmentVariable('RAPIDAPI_KEY', '<your key>', 'User')
```

Programs started after that see it, including the morning task. The variable stays in your PowerShell history, which is why the file is the main way.

## 5. Run the first search

From the `clearlist` folder:

```powershell
node scripts/jsearch-run.mjs --max-requests 1
```

You should see a line like:

```
JSearch: 1 requests, 10 results, 3 stored with the employer's own posting, 1 new employer boards; leads {...}
```

What it can say instead:

| Message | Meaning |
|---|---|
| `no RAPIDAPI_KEY set, skipped` | The key wasn't found. Check the file name and the `RAPIDAPI_KEY=` line. |
| `stopped: JSearch answered 403` (or 401) | The key is wrong, or the free plan isn't subscribed (step 2). |
| `stopped: JSearch answered 429` | The month's quota is used up. It resets on your subscription date. |

After that, nothing else is needed. The morning run (`scripts/deploy/daily-run.cmd`) does 4 searches a day after sourcing. That is about 124 a month, and each of the 10 searches comes round every two or three days. New jobs appear on Today after the morning's match step.

## 6. Check how much of the quota is used

```powershell
node scripts/jsearch-run.mjs --status
```

It prints two numbers:

- **Clearlist's own count:** requests sent in the last 31 days, out of 150. Failed requests count too. Clearlist stops at 150 and sends nothing until older requests drop out of the 31 days.
- **RapidAPI's count:** how many requests your plan has left this month, as reported by the last search. Clearlist also stops when this reaches 10.

You can also see usage on RapidAPI: open https://rapidapi.com/developer/dashboard, then **Apps**, your app, then **Analytics**.

To use fewer requests, lower the cap. For example, `JSEARCH_MONTHLY_CAP=100` in the same `.env` file. The cap can't be set above 200.

## What Clearlist does with each search result

| Where the job leads | What happens |
|---|---|
| A job board Clearlist already reads (Greenhouse, Lever, Ashby, Workday, …) | The board is added to `C:\Users\<user>\clearlist-data\jsearch-boards.json`, and the national pass reads it from then on with the usual open/closed tracking. |
| The employer's own site or iCIMS/Taleo page | Stored with that link. It goes through the same location, title and seniority filters and the morning posting check. If the page can't be checked (iCIMS and Taleo forbid it), the job stays on Today only while JSearch keeps listing it (3 days). |
| Only LinkedIn, Indeed or other aggregators | Kept as a lead marked `employer_posting_not_found`. It is never shown and never offered to auto-apply. |

## The robots.txt exception

`jsearch.p.rapidapi.com/robots.txt` says `Disallow: /`. On 2026-12-02 you approved one exception, and only for this API:

- only `GET /search-v2` on that exact host (JSearch removed its old `/search` in 2026);
- only when your key is set;
- never an HTML page;
- never past the monthly cap.

Every other site is still checked against its robots.txt as before.

## Turning it off

Delete the `RAPIDAPI_KEY` line (or the `.env` file). The morning run then skips JSearch.

Unsubscribing on RapidAPI (JSearch page, **Pricing**, **Unsubscribe**) stops it for good.
