# Batched questions and dialogue until agreement

[Back to the agent entry](../../../AGENT.md)

> Small questions in one message, question order, the other model's answer as a draft. Web chat commands - [usage](../usage.md).

## Many small questions - in one message

A round in an external chat takes minutes: open the chat, send the question, check until the answer arrives. Twenty small questions sent individually to a chat take twenty rounds and hours of waiting; the same twenty questions in a numbered list in one message take one round. Seventeen checks in sequence, one chat per check, take about three hours; the same checks in batches over three chats take about half an hour. A queue of dozens of chats with one question each is not used.

- **Questions on the same topic and at the same level go into one message** (case reviews, wording checks, batches of tests for a critic): each has its own number and material, and the message asks for answers by number.
- **The limit is message length:** the web chat message limit ([usage](../usage.md)). If they do not fit, send several messages, one per batch, not one per question.
- **A question whose answer changes the other questions does not go into the batch:** send it first and separately, then send the others after its answer.
- **Order - from the most important and fundamental to what can be omitted.** This applies to the chats in a series (which pass goes first), the questions within a message and its attachments. Put first what the rest depends on and what provides a confirmed defect with a cost: how to fix an issue already found, the foundation (process lifecycle, data, money). Put clarifications, polish and things that may not be needed last. A series of long rounds may stop halfway (the owner decides enough is enough, time runs out, the limit is reached); by then the main questions must have been asked, not the least important ones. Within a long message, the other model also examines the first points in more detail than the last ones.
- **Independent batches - in parallel:** different services and different chats in the same service ([usage](../usage.md)).

A separate chat per question is justified only when each question requires a long conversation with follow-up questions. One short question does not need its own chat.

## The other model's answer is a draft, not a verdict. Keep talking until you agree

Sending a question and bringing the very first answer to the user is the wrong way to work. The other model knows only what you wrote about the project and what it read through the access you gave it; it can misread either. Its first answer therefore often contains two things you need to challenge: a generic solution where you have already built something, and an assumption about your system that does not match reality.

Follow this procedure:

1. **Read the answer and check it against the CODE**, not against memory or a previous answer. Which of its suggestions already exist under another name; what is already handled by another entity; which of the other model's assumptions is wrong.
2. **Write back in your own words: what is actually built, what the other model misunderstood, and what you want to do differently.** Not "thanks, I'll keep that in mind", but directly: we already do this in this way, so your third point does not apply to us; here you assumed one thing, but our system does another; here we want to do things differently, because.
3. **Keep asking while anything remains unclear.** An answer that does not make clear what to do in practice is a reason for another question, not a report to the user.
4. **If you disagree, what is visible in the code and on the live page settles it.** The model's answer is an argument, not the truth; but do not defend your own previous opinion just for the sake of it either - the other model regularly notices things you missed.
5. **Bring the user the outcome of the dialogue**, not a summary of the first answer: what you agreed on, what was checked against the code, and what remains for the user to decide.

Every round goes to the SAME chat (`--task <the same task>`, the continuation rule is in [usage](../usage.md)); otherwise the other model remembers neither the question nor its answer and starts from scratch.

A sign that a round was skipped: the report to the user contains names of entities that do not exist in the project, or a proposal to create something that already works under another name. This means the answer was accepted without checking it.
