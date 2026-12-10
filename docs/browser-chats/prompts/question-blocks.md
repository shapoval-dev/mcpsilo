# Question prompt: facts and six blocks

[Back to the agent entry](../../../AGENT.md)

> Gathering facts, how to fill the six blocks, question size, real example, excerpts, what must not be included. Entry - [writing.md](writing.md); the order of the whole message (reset line, access block, task) is there.

## Before writing - gather facts

First gather the facts that affect the answer. Open the available code, screen, document, configuration or log yourself; do not put a guess into the prompt just because it is plausible.

Keep a fact if, without it, the recipient would make a wrong assumption in at least one reasonable answer, suggest something impossible, confuse the actors or have to ask a follow-up question. Remove the rest of the background.

Distinguish three things:

- **Verified fact** - what the system does today, what has already been decided, what is directly visible in the source.
- **Constraint** - what cannot change in this task or what should be sacrificed last.
- **Unknown** - a fact that could not be verified and that really changes the answer.

Do not turn an unknown into a fact. If the unknown matters, state it directly and ask the recipient to analyze both branches or specify what information is needed to choose between them.

Do not retell the project history. Describe the current state. Keep past events only when a previous attempt itself creates the current constraint or explains the observed behavior.

**A question about a law - three questions, not the text of the law.** Evaluate a law through three questions: how to comply with it, who must comply with it, and whether anyone enforces it against businesses like ours. The prompt asks for the law and the official sources, for how it is applied in practice, and for enforcement precedents for each named law (decisions, orders, fines with company names and dates), not just an excerpt from the text. An answer containing only the text of the law is half an answer, and without precedents the requirement is not presented to the owner as a finding. A lack of enforcement does not make a rule optional: report it as a risk, not as a release. If the owner's decision on such a law is recorded, include it in the prompt as a constraint.

## How to fill the six blocks

### 1. Product and audience - establish the frame of reference

In the first sentence, name the product and who makes the decision or encounters the problem.

Add only audience characteristics that change the solution: technical skills, device, frequency of use, who pays, who performs the action, who sees the result.

Do not list the entire product. If the question is about an expenses page, do not describe authentication, product imports and notifications.

A good test: after the block, the recipient should understand "who we are designing for and in what system", but does not yet need to know the design of the entire system.

### 2. What is already built - describe the task boundaries

Describe the existing system through its behavior, not its code structure.

Call content placeholders (links to future accounts, photo slots, test contact details) placeholders and state explicitly that the actual content will be inserted later without reworking the page, and that they should be evaluated as working content.

State:

- what the person can already do;
- what the system already stores and knows;
- which states actually exist;
- what is already shown on the screen;
- which actions are already available;
- which parts of the solution are already settled and do not need to be reinvented.

Give numbers where they are facts about the existing system and change the answer: the number of channels, existing states, payment options, screens, roles.

Do not name an application layer, table, class or method instead of describing behavior. Write "every business has its own end date of the paid period", not "the paid_until field is stored in Business".

Put the fact that narrows the solution space most first. Put details, exceptions and rare cases after it.

### 3. Problem - show the observable contradiction

Describe the problem as a sequence:

- initial state;
- a person's action or an event;
- what happens now;
- what the person sees or does not receive;
- the practical consequence.

If the problem appears only through a sequence of events, do not replace it with an abstraction like "the logic is inconvenient". Show the sequence.

Do not include the desired interface or architecture design in the problem description. You may name the unmet need: the person does not understand what happened; data continues to be stored forever; an action cannot be completed; the cost of the solution becomes disproportionate. Leave the way to fix it to the recipient.

If there are several problems, separate them only when each can receive its own answer. Keep the causes and consequences of one problem together.

### 4. Constraints - distinguish settled decisions from preferences

First state decisions that are already settled and will not be reconsidered in this conversation. Then state physical and product constraints. After those, state the criteria for choosing between permissible options.

A settled decision can be stated without fear of "suggesting the answer" if it is not a candidate solution to the current question. The sentence "we are not introducing a separate screen now" sets a boundary. The sentence "so I suggest putting a button in the header" already suggests the current answer.

State selection criteria in observable terms: not "it needs to be done well", but "there is no dedicated support, the developer handles the reports"; not "the interface should be simple", but "the main user works from a phone and visits this section only occasionally".

Add the reason for a constraint only when, without it, the recipient would reasonably suggest removing that constraint.

**A question about implementing a task carries its scope:** exactly what is to be built, and what is out (for example "queues, durable jobs, retries, response checks, logging and other hardening are out unless the task does not work without them"). Plus a request to split the answer into "needed now" and "can come later", with a reason for every point of the first part. Without this an outside model honestly advises a full production system, and the advice grows far beyond the task.

### 5. Material - give the recipient a task for the files

Introduce each project path or attachment in one line: what it is, why it is needed and exactly what to look at in it. When the model reads the project through mcpsilo, the paths come from the access block ([Giving ChatGPT a project](../../chatgpt-project-access.md)); name only the relevant ones, not every visible file.

Write: "I am attaching a screenshot of the page after a failed upload: what matters is the message above the form and the state of the photo after the page is refreshed."

Do not write: "Screenshots are attached, take a look."

If a short excerpt from a large document matters to the answer, insert the excerpt directly into the message and attach the full document only to verify the context.

If the entire document matters, state what role it plays in the question: source of current rules, example of a real interface, contract with constraints, specification of existing behavior.

### 6. Final question - close the task

Ask one main question, even if it contains several related points.

All subpoints must help make one decision. If a subpoint can be removed without changing the main answer, it is a separate question and must go into another conversation.

If a recommendation is needed, state the selection criteria before the final question, and in the final question ask the recipient to compare permissible approaches against these criteria and explain the basis for the choice.

If wrong assumptions are especially dangerous, ask the recipient to name separately the assumptions without which the recommendation stops working.

The last line must allow a direct answer. "What do you think?" does not specify a result. "How would you set this up under the described constraints, which options are really viable here, and which one would you choose for a product like this?" does.

**A verification question ("what did we miss", "confirm the design") asks for problems, but not for the sake of finding problems.** Without this qualification, an external model always finds issues, even when the solution works, and real problems get lost among minor ones. The end of the question explicitly states that one of two kinds of answer is needed: either "everything is covered, the design works", or a list of real problems with a reason for each; looking for problems just to find them and giving improvement advice are not needed; if the conclusion depends on a fact missing from the description, state that fact separately. A working wording: "We do not need a search for problems for the sake of problems, and we do not need improvements. We need an answer of one of two kinds: either everything is covered and the design works, or a list of specific cases that do not fit or break, with a short reason and your solution for each."

## Question size is determined by the number of dependencies

Do not stretch a short question into six visible sections just to follow the structure. The structure must be preserved in meaning, not in the number of headings.

**Write a short question** in several consecutive paragraphs without headings if the context, existing design, problem and constraints fit without losing their distinctions. Do not create an empty block just for the format.

**Divide a large problem statement** into explicit headings by meaning. Within a section, put the fact that leads to the conclusion first, then the supporting details. Group facts of the same type into a list.

Expand the text only for a new fact that removes a remaining risk under "Before writing - gather facts". Do not add a detail just because it is known.

If a large question cannot be shortened without losing constraints, help the recipient navigate it rather than retelling it: short headings, lists of facts of the same type, separate excerpts and one final question.

## When the problem is visible only in a real example

First show one real or precisely reproducible case. After it, state in one sentence what general problem the case demonstrates.

Build the case as follows:

1. What was there before the action.
2. What the person did or what happened.
3. What the system actually did.
4. What the person saw.
5. What consequence followed.

Do not make the recipient infer the rule from the example on their own. After the sequence, write why the case matters: "So a customer's activity extends the retention period of the data of a business that itself stopped using the service long ago."

If one example could create a false rule, add a contrasting case that shows the boundary of the problem. Do not collect a catalog of examples of the same type.

Do not replace a fact with an assessment. Instead of "the screen looks broken", describe: "after the click a success message appears, but the photo does not appear in the card and is still missing after the page is refreshed".

Do not add a suspected cause to an example if it has not been verified. "The photo was not saved" is a fact. "The request was lost because of a race" is a hypothesis.

## How to include excerpts

Give an excerpt after the brief problem description and before the final question.

Before the excerpt, state what the text is and which fact from it matters to the question.

Keep the smallest continuous fragment that preserves the meaning of the relevant rule. Remove neighboring sections that do not affect the question.

After the excerpt, state the observed discrepancy separately if it is what prompted the question: "The document promises that intake stops after this date. In the actual behavior this date is not checked."

Do not retell the entire excerpt in your own words. The introductory line is for orientation; the excerpt itself is for evidence.

If the text is long, put secondary supporting material in an attachment. Put in the message body what the recipient needs to understand the question before opening the file.

If attaching several materials, assign each a separate role. Do not provide a pile of files "for context".

## What MUST NOT be in a question prompt

- **My own solution** - not in full, not as a hint, not as "we are leaning towards". It biases the answer: the recipient analyzes the suggestion instead of devising its own, and the user gets an echo rather than a second opinion.
- **Predetermined thresholds and numbers for "how it should be"** - unless they are a constraint from point 4.
- **Class, file and function names and lines of code in the question text.** Frame the question in the language of the domain: owner, channel, bot, list. Entity names create the false impression that the recipient must reason about the code. The exception is the access block and the lines that introduce a path: they name exact paths and what to look at.
- **A retelling of what I already tried**, except when the attempt itself is part of the problem.
