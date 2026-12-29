# Gmail Inbox Control
> <i>Take control of your Gmail Inbox!</i>

- Are you tired of strangers, irrelevant and cold emails coming straight into your Inbox?
- Are you annoyed by unknown senders being mixed into your important and urgent emails in your Inbox?

With the Gmail Inbox Control **only email senders that you have allowed will end up straight in your Inbox**. All other emails will end up in a Screening label in Gmail, for a later time.
From there you can easily Allow or Disallow new people from sending you emails.

It's implemented as a Google Web App, on top of Gmail & Google Spreadsheet. Inspired by [Hey’s Imbox](https://www.hey.com/features/the-imbox/), and technically from [gmailFilter](https://github.com/PlanetEfficacy/gmailFilter).


**Contents:** [What's new](#whats-new) · [How do I use it?](#how-do-i-use-it) · [Settings](#settings) · [How do I install it?](#how-do-i-install-it) · [Upgrading](#upgrading-from-an-earlier-version) · [Troubleshooting](#troubleshooting)

## What's new
*December 2026*

| | Before | Now |
|---|---|---|
| **Marking as spam** | Ignored, the sender could come back | The sender is disallowed |
| **Several senders from one company** | Each address had to be disallowed | The second one disallows the whole domain |
| **People you have emailed** | Ended up in *"--Screen"* | Allowed automatically |
| **Disallowing someone you allowed before** | No effect, Allow always won | Your latest choice counts |
| **Fake display names** | A stranger calling themselves `boss@yourdomain.com` could get in | Only the real email address is compared |
| **Empty row in the Allowed list** | Let everyone in | Ignored |
| **Mail from disallowed senders** | Archived without a trace | Archived with the label *"--Blocked"* |
| **Old mail** | Kept forever | Can be moved to Trash (off until you turn it on) |
| **One mail that fails** | Stopped the whole run | Is skipped, the rest continue |

Do you already use GIC? See [Upgrading from an earlier version](#upgrading-from-an-earlier-version).

## How do I use it?
1. All new emails will be moved from your Inbox into the *"--Screen"* label.
1. In the *"--Screen"* label view, you can choose to **Allow** the sender of that email to arrive in your inbox next time, or block them with **Disallow** or Gmail's **Mark as spam**.
2. After this step, allowed email senders will stay in your Inbox, Disallowed or New email senders will not appear in your Inbox.

![image](https://github.com/mackeian/gic/assets/789341/0e72e74c-e3f4-4ee5-abf1-2c612b7058f8)


### The labels
| Label | Who adds it | What it means |
|---|---|---|
| *"--Screen"* | GIC | New sender, waiting for you to decide |
| *"--Allow"* | You, or GIC on allowed mail in the inbox | Let this sender into the inbox |
| *"--Disallow"* | You | Block this sender. A choice you make: GIC adds the sender to the Disallowed list and removes the label |
| *"--Blocked"* | GIC | Mail that was kept out of your inbox, because you disallowed the sender |

**Why both *"--Disallow"* and *"--Blocked"*?** *"--Disallow"* is the button you press, *"--Blocked"* is the result. With a single label, GIC could not tell your choice from its own marking: if you removed a sender from the Disallowed list, their old labelled mail would block them again.

"Archived" is Gmail's word for mail that is not in the inbox. It is not deleted, and you find it under its label or in All Mail.

### Allow a sender
1. Go to *"--Screen"* label
1. Select one or multiple emails
1. Add the label *"--Allow"* to the selected emails
1. *(The marked email's will soon be removed from the screening label automatically.)*
1. **From now on:** the senders will end up in your Inbox directly, and not go to screening.


![Allow](https://github.com/mackeian/gic/assets/789341/e7aaad87-376f-4902-9df5-feeefff4fa6c)

### Disallow a sender
1. Go to *"--Screen"* label
2. Select one or multiple emails
3. Add the label *"--Disallow"* to the selected emails
1. *(The marked email's will soon be removed from the screening label automatically.)*
5. **From now on:** future mail from the senders skips your Inbox and Screen. You find it under the *"--Blocked"* label.

### It learns from what you do

**Mark as spam**

If you mark a mail in *"--Screen"* as spam, its sender is disallowed. The same goes for allowed mail with the *"--Allow"* label. These are not picked up:
* Mail that Gmail puts in Spam by itself
* Mail from your own domain
* Mail you mark as spam before GIC has seen it (up to 10 mins)

**Whole domains**

When you disallow a second address at the same domain, every sender at that domain is blocked. These are never blocked automatically:
* Shared domains (Gmail, Outlook, Google, LinkedIn...)
* Your own domain
* Domains where you have allowed someone

**People you write to**

An unknown sender you have emailed before is allowed automatically.

**Your latest choice counts**

Disallowing a sender removes them from the Allowed list, and the other way around.

### Old mail is cleaned up
Every night, GIC looks for mail in *"--Blocked"* older than 30 days, and unreviewed mail in *"--Screen"* older than 90 days. `CLEANUP_MODE` in the *SETTINGS* tab of the spreadsheet decides what happens to it:

| Option | What happens |
|---|---|
| `PREVIEW` (default) | Nothing is trashed. The mail is only listed in the *CLEANUP PREVIEW* tab |
| `ON` | The mail is moved to Trash. Gmail deletes it after 30 days |
| `OFF` | Nothing happens |

Start with `PREVIEW`, and change to `ON` when the list looks right.

These are never trashed:
* Starred mail
* Threads you have written in
* Mail with any other label of yours
* Mail in the inbox
* Mail archived by earlier versions of GIC, since it has no *"--Blocked"* label

### Settings
Change these in the *SETTINGS* tab of the spreadsheet. They apply from the next run.

| Setting | Default | What it does |
|---|---|---|
| `CLEANUP_MODE` | `PREVIEW` | `PREVIEW` only lists what would be trashed, `ON` moves it to Trash, `OFF` does nothing |
| `TRASH_BLOCKED_AFTER_DAYS` | `30` | Age before mail in *"--Blocked"* is trashed |
| `TRASH_SCREENED_AFTER_DAYS` | `90` | Age before unreviewed mail in *"--Screen"* is trashed |
| `BLOCK_DOMAIN_AFTER_SENDERS` | `2` | Disallowed addresses needed before the whole domain is disallowed. `0` turns it off |

A value that is not valid is ignored, and the default is used.

The lists also show why each sender was added: column B has the date and column C the reason, for example `marked as spam` or `auto: domain`. Remove the row to undo it. To make sure a domain is never disallowed automatically, add `@example.com` to the Allowed list.

### Technically: How does it work ?
* **Every 10 mins** (`gic_run`): updates the lists from your labels and spam marks, then goes through the inbox:
  * 1) Mail from allowed senders stays, marked with **--Allow**
  * 2) Mail from disallowed senders is archived, marked with **--Blocked**
  * 3) Mail from unknown senders is archived, marked with **--Screen**
* **Every night** (`gic_cleanup`): cleanup, see above.

**Notes:**
* You can add / change / remove senders directly in the Spreadsheet database (see below)
* To allow a disallowed sender again, add *"--Allow"* to a mail in *"--Blocked"*, or move them between the lists in the spreadsheet.
* You can change the timing of the triggers in https://script.google.com/home/triggers
* The script never deletes emails permanently. It moves them to Trash only if you turn cleanup on. The script runs only within your google account, there are no servers etc. No data or information is shared outside your own account. The source code is provided on this page. <i>However</i> due to lack of granularity in the Gmail & App authorization scopes, the script does  not work with less priviledges than the ones asked for.

## How do I install it?



### Option 1: Install manually
* Create a Google App script on your own in your organisation (https://script.google.com/home)
* Create a new project, and paste the code from this repo (Code.js and index.html).
* Then run the app, by creating a deployment of it ([Deployments doc](https://developers.google.com/apps-script/concepts/deployments))
* Lastly: Go to the web app url (visible in the Deployment option in Google Scripts) - that will initialise all functionality.

### Option 2: Install by URL
* Go to the Web app page: [https://script.google.com/macros/s/AKfycbxo94OmzTiP9IXIPSbv4iaT8fmpOdYGH0ksh4DhyfeXSAmngwys7sJvS7D1tNn3Yree6Q/exec](https://script.google.com/macros/s/AKfycbxo94OmzTiP9IXIPSbv4iaT8fmpOdYGH0ksh4DhyfeXSAmngwys7sJvS7D1tNn3Yree6Q/exec)
* Approve the scopes and install the app
* After successfully approved, the web app page will show the installation status and you are ready to go!

### Upgrading from an earlier version
1. Open your project on https://script.google.com/home and replace the contents of Code.js and index.html with the ones from this repo. Save.
2. Choose the function `init` in the toolbar and click **Run**. It adds the new label, settings and triggers, and removes the three old triggers. Your lists are kept.
3. For the setup page to be updated too: **Deploy → Manage deployments → Edit → New version**.

The script asks for no new permissions.

## Starting tips

### The Database
To get started, it can be good to add your organisations email domain (and close collaborator organisations domains) to Allowed senders directly, to save some time in screening emails. You can do that by adding a row in the Allowed senders sheet of the Database spreadsheet, with the content "@yourdomain.com" (see image below). Then all email senders from that domain will be allowed, and come directly to your inbox. It works the same for the Disallowed senders tab.

| Entry | Matches |
|---|---|
| `ann@example.com` | That address |
| `@example.com` | Every address at exactly that domain |
| `example.com` | Every address at that domain and its subdomains |

The most specific entry decides, so you can disallow `@example.com` and still allow `ann@example.com`. If both lists have the same entry, the sender is allowed. Only the email address is compared, never the display name.

The list is stored in the Database Spreadsheet, which is created once you load the Setup page, and is found here:
* Link on the Setup page of this web app, or
* Search on https://drive.google.com/drive/ for "GIC - Gmail Inbox Control".

* ![image](https://github.com/mackeian/gic/assets/789341/76370c56-875b-49cc-9485-39fd7d73b1b7)
## Troubleshooting
### Installation checks
Have a look at the setup page of the web app, as it automatically tries to create all labels, triggers and the database spreadsheet when it loads (if they do not already exist), and also shows the status of them.

**How to find the setup page:**
* Go to your Google Scripts (https://script.google.com/home?pli=1)
* Click on the GIC - Gmail Inbox Control
* Go to Deployments (Top right) - Manage Deployments
* Under **Web App Url**, you can see the link to the setup page.

![Screenshot 2025-01-03 at 15 15 18](https://github.com/user-attachments/assets/cd7bedd8-b5c4-4bc3-aaac-a8712386dd40)


**The setup page:**
![Screenshot 2023-07-22 at 10 06 28](https://github.com/mackeian/gic/assets/789341/6c4f98ac-233b-4853-900a-7ddc711abbe4)


### Try manually
You can run the triggers manually if you have troubles, just go to the Setup page of this web app where there are test buttons or find the Triggers yourself (https://script.google.com/home/triggers).

### Nothing happens / Unallowed emails stays in the inbox
Note that the triggers are scheduled every 10 mins as a default, this means that for up to 10 mins emails can be in your inbox until they are moved. You can change the periodicity of the triggers if you want this to run more often.

You can also look at the logs of the Triggers (https://script.google.com/home/triggers), to see if there are any errors there.
![Screenshot 2023-07-22 at 10 09 53](https://github.com/mackeian/gic/assets/789341/286c278b-ba85-45b1-bf25-d9e43e4f28ed)

### Error emails
Sometimes the scripts might fail, for different reasons (API's doesn't respond, trouble with the connection etc). Since the scripts run periodically and very frequent, this is not a big issue if it happens once or twice. You can see all errors in the logs and also change the error emails recevied by the application in Triggers:
![Screenshot 2023-07-22 at 10 11 39](https://github.com/mackeian/gic/assets/789341/3bcc215f-549b-4371-adc9-8ef8abda92f5)


### Uninstall
To uninstall the app, go to your Connections (https://myaccount.google.com/connections), find "GIC - Google Inbox Control", and remove it and all access for it.

## Development
`node --test` runs the tests against a simulated Gmail. No dependencies are needed.

# Feedback, thoughts & improvements
Feel free to submit a PR or send me an email if you have any questions, feedback or thoughts of improvement.
