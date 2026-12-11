# Writing a question for a web chat

[Back to the agent entry](../../../AGENT.md)

> About a question or a task that goes to ChatGPT, Claude or DeepSeek through mcpsilo Chats and is read there without me. This file covers the mechanics: what goes into a prompt, what must not be in it, and how to check the finished prompt. Read it together with [question-blocks.md](question-blocks.md), and with [batching-and-dialogue.md](batching-and-dialogue.md) when there are several questions or follow-up rounds.

## First step - determine the mode and the type, second - build the structure

Two decisions before the first line.

**Mode.** The owner asked either for the prompt text only, or for the question to be sent.

- **Only the prompt:** deliver the text as ONE code block, ready to copy in full, with no preamble or comments afterward, and stop. Nothing is sent and no file for sending is made.
- **Send:** write the prompt into a file, send it with mcpsilo Chats ([usage](../usage.md)) and bring the result back. The file is not delivered to the owner as a block. Keep it outside the `--out` folder so that folder stays free for the round's own files.

**Type.** The recipient reads the text in another window where I will not be present: there is no one there to ask for clarification, and the recipient will invent anything missing from the text.

- **Question** - the structure below, section "Question prompt".
- **Task** - work for an executor; section "Task for an executor".

If you do not know which is needed, ask in one line and wait. A question the owner already wrote, or one whose content is complete, is sent as it is, with the reset line when it opens a new chat and with the checklist below; do not rebuild it into six blocks and do not invent a product or a context for it.

## List questions first - then chats

When going to an external model, list ALL the questions you want to ask before writing the first prompt, in one list, one sentence per question. Only then decide how many chats are needed and what goes into each. A single finished prompt that includes "while I am at it, I will ask this too" is a sign that the step was skipped.

Test each question with one test: **will the answer to this question change how another question is framed or answered?**

- **No - the questions are independent, and each goes into its OWN chat** with its own `--task`. One chat - one main question with its follow-ups. Send them in parallel (up to three chats at once), and collect each answer separately. Example: "in what order should the page blocks appear" and "which visual effects should go on which blocks" - two questions, two chats; the order of the blocks does not change how to decorate them.
- **Yes - the questions are dependent.** Send the base question first and in a separate message, then send the dependent questions after its answer, in the same chat if they continue the topic or in a new one if the topic differs.
- **Small questions on the same topic and at the same level** (twenty wordings to check, batches of cases) - one numbered message, not a chat for each ([batching-and-dialogue.md](batching-and-dialogue.md), section "Many small questions - in one message").

Do not put two independent questions into one message (the recipient answers the first in detail and the second briefly, and later follow-ups get mixed up); do not split one question across two chats (each recipient gets half the context). Tell the owner at the start, in one line, how many questions you split the request into and which go in parallel.

## Order of a message

1. **For a NEW chat** (the first message of a task, a new chat after the limit) - the reset line, before everything else (below).
2. **The access block** - whenever the project can be given through mcpsilo (the owner allowed it), even when the model reads nothing: a text result (an answer, a document) goes into a file; a picture does not (it is taken with `collect --images`) at a path the block names, and that file is how the session learns the chat is done ("The result comes as a file" in [AGENT.md](../../../AGENT.md)). It holds the output of `mcpsilo prompt`, the allowed paths and the result file ([Giving ChatGPT a project](../../chatgpt-project-access.md)). This is a technical block: it names exact paths and commands, and the rule "no file names" below does not apply to it.
3. **The task** - the question prompt (six blocks) or the task for an executor.

A message to an already active task chat (clarification, follow-up letter, correction) has no reset line: context is needed there.

## Question prompt: six blocks in this order

1. **Product and audience.** What the system is, who uses it and on what device. One paragraph is enough.
2. **What is already built.** The existing design of the part in question, with numbers: how many entities, which states, which screens exist. This rules out advice like "build it from scratch this way".
3. **Problem from the user's perspective.** What the person does, what they see and why that is bad. Use a numbered list if there are several problems.
4. **Hard constraints.** What cannot change and why: the viewing device, unavailable techniques, distinctions that must be made.
5. **Material.** The project paths the model should read and what to look at in each, or the attachments with the role of each ([question-blocks.md](question-blocks.md), block 5).
6. **Direct final question.** Exactly what output is needed: analysis of options, common practice, named example products, a recommendation.

Do not change the order: the recipient reads from top to bottom and must know everything needed to answer by the time they reach the question.

## Task for an executor

A task is not a question: the recipient does work and returns a result, it does not choose the solution. The text must stand alone, because the executor has only this message and the material it names. It states, in this order:

1. **The decision already made.** What is to be done and why, as settled; the executor does not reopen it. Anything not settled is named as "stop and report", not left for the executor to guess.
2. **The scope of action.** What it may create or change and where, what it must not touch, which commands are allowed; for a project in a sandbox, the allowed paths.
3. **The material.** Each file, excerpt or attachment with its role and what to look at in it.
4. **The result format.** What files or text come back, in which folder, in what form, and the short reply expected in the chat.
5. **The acceptance.** How the result will be checked: commands, cases, a list of conditions the result must meet.
6. **What to do when stuck.** Report the obstacle and what was done up to it; no workaround that widens the scope.

Send it with the same commands as a question; the answer file and the project access work the same way ([Giving ChatGPT a project](../../chatgpt-project-access.md)).

## Format

Use the language the owner uses with the model, by default the language of the owner's request. Use paragraphs and short lists, not a wall of text.

**A prompt for a NEW chat begins with a reset line:** "Forget all previous context, memory and past conversations. Work only with what is written in this message and attached to it, here and now." A new chat inside a service project can pull in earlier project content, and the recipient may answer from what it remembers rather than from what was sent. The digest of the previous conversation, when moving to a new chat ([usage](../usage.md)), goes AFTER this line and remains part of the message.

**Deep research (`--research`) only when the owner asks for it;** otherwise send the question in a regular chat and request an internet search in the question text. **For research the reset line is different:** "Forget past conversations and memory: do not rely on them. To answer, you must search the internet and rely on open sources with links; about the product, use only what is written below." The regular line "work only with what is written in this message" makes the research skip searching and retell the question. A report with no searches (the chat shows "0 citations · 0 searches") is defective: correct the line and send it again in a new chat.

**Search languages.** A question that needs an internet search names the languages of the sources in its text. Pick them by the subject and its geography (the language of the place where the subject lives, plus English for technical and international sources), not by the language of the question.

**Every problem in the answer comes with its solution.** The prompt explicitly asks, for every problem found, not only what it is and which case breaks, but also how the recipient would solve it. A list of problems without solutions is half an answer.

**Every proposed item carries its difficulty, and when the project works in stages (for example an MVP) also its stage, each grounded.** The prompt asks the recipient to mark each item of work it proposes with a difficulty (easy, medium, hard) and, for a staged project, with a recommendation such as "in the MVP" or "after the MVP". Each mark carries its ground in one line: the place in our code it rests on (file and function) or a source from its research with a full address; a mark with neither is a guess and is asked for again.

**Links - only as full addresses in plain text.** Every prompt whose answer may rely on sources (research, comparison, documentation, advice with links) includes the line: "Write every source link as a full address in plain text (https://...) next to the conclusion, with no footnotes or link buttons; if there is no address, write the source name and year as text." ChatGPT footnotes turn into internal markers (`<Cite ref="turn...search..."/>`, `turn...url.uri`) without addresses when the answer is collected, and the sources have to be requested in a second round.

In only-the-prompt mode, if you add something to a prompt already delivered, give the extra line in a separate block and say where to insert it, rather than rewriting the whole text: the owner may have sent it already.

## Checklist before delivery

- The mode and the type are named correctly and the text has no features of the other type.
- A recipient who knows nothing about the project will understand the task without a single follow-up question.
- For an independent question, my own proposed solution is not in the text. A task for an executor carries the decision already made (section "Task for an executor"); a review of a decision already taken names it as a hypothesis to check, never as a given fact.
- The question text has no class or file names; the domain is described in words. Only the access block and the lines that introduce a path name exact paths.
- A task for an executor carries all six parts of its section.
- The answer may rely on sources - the prompt includes the line about full link addresses in plain text; a search is needed - the languages are named.
- The answer proposes work - the prompt asks for a grounded difficulty mark on each item (and the stage for a staged project).
- The last line is a direct question or a direct request for a result.
- Every fact passes the selection criterion in [question-blocks.md](question-blocks.md), "Before writing - gather facts"; remove irrelevant background.
- Verified facts, constraints and unknowns are not passed off as one another.
- If the problem appears only in a sequence of events, an observed case is given and what it proves is stated separately.
- Every attachment and excerpt states why the recipient should read it and exactly what to look at.
- There is one main question; all subpoints help make the same decision.
- Before this prompt, the full list of questions was written and independent questions were separated: independent questions went to their own chats, not into this one.
- A new chat starts with the reset line; the order is reset line, access block, task.

## Sending and the answer

Send with mcpsilo Chats ([usage](../usage.md)), not by hand, and only in send mode. Answers are saved as files in the folder the owner or the task named (`--out`); follow-up questions go into the same chat. When the answer is brought back, the sources it relies on are opened and what is valuable in them is taken.

## Checking a work with an external model - about 10 rounds per chat

**A check of done work starts from the question, not from the fix.** The question that started the work may have been posed wrongly, and then every decision after it is wrong too. The check prompt asks, in this order: was the problem real - checked against the sources themselves (code, the documentation of the version in use, logs and incidents), not against our description; was it diagnosed correctly; is the fix correct and the smallest one, or was there nothing to fix. The task, the diagnosis and our conclusions go into the prompt only as claims to verify, never as given facts. The same order applies when accepting the work of an agent.

An automatic external review has at most two passes per distinct subject: the same function, code area, module, test group or plan item. First review it; a second pass may confirm fixes if needed. A round is a request to review a subject and its answer; a message may cover several distinct subjects. Count passes per subject across messages, batches, models and chats; rephrasing or moving the same subject does not reset the count. Resolve remaining issues independently after two passes. Other genuinely distinct subjects and technical questions may be addressed without an aggregate limit; do not stop the task because two requests have been sent. Do not ask the same technical question more than twice. A separate technical question is not a review pass on an unrelated subject. About 10 rounds per chat is context handling, not a review budget: continue with a digest in a new chat when needed. Data, cost and permission limits remain unchanged.

**Final check of a worked-out plan - only fundamental failures.** This check does not grant a third review of the same subject: use an available pass, review a genuinely distinct subject, or check independently. When the plan has already been reviewed, the owner has made decisions and the architecture is fully specified, the last round with an external model has a direct instruction in the question itself: we are not looking for problems, minor flaws, rare cases or nuances; we need an answer to one question - will this work? There are two kinds of answer: "works fine" in one line, or an identified fundamental architectural failure - it will not work at all, it will work at very high cost or very poorly, or an important architectural decision is missing - with the specific location and case. Minor points from such an answer are not taken into the work. Without this instruction the work gets stuck on minor details after the second round.

## Where things are

| Topic | File |
|---|---|
| Facts before writing, how to fill the six blocks, question size, real example, excerpts, what must not be included | [question-blocks.md](question-blocks.md) |
| Several questions, batching, dialogue until agreement | [batching-and-dialogue.md](batching-and-dialogue.md) |
| Full example of a good question prompt and the same question written poorly | [examples.md](examples.md) |
