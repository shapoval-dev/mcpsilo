# Question prompt examples

[Back to the agent entry](../../../AGENT.md)

> A good and a bad question prompt. Entry - [writing.md](writing.md).

## Full example of a good question prompt

```text
I need advice on how a small SaaS product should set up intake of problem reports from its users.

The product helps small business owners connect their customer communication channels and manage them from one dashboard. The product's user is the business owner, usually a non-technical person who often works from a phone.

The product has no dedicated support. The same person who does the development will handle the reports. Right now there are ordinary server logs and an error log, but there is no user-facing channel for reporting a problem.

The problem showed up in a real case. An owner uploaded a product photo twice. The interface showed no error, but the photo did not appear. After the second attempt the person simply left the page. The server logs did not flag this case: from the server's point of view the request completed successfully. We learned about the problem by chance, from a conversation with the owner.

So we need a way to learn not only about technical errors the server caught, but also about situations where the system formally worked and the person on the screen got a wrong or confusing result.

There will be no separate support team for now. We cannot build a process that requires constant on-call duty or manual handling of a large stream. The user is non-technical, so we cannot require them to describe the browser, the request, the error code or other technical details. It is also important not to turn every screen of the product into a set of support buttons.

I am attaching a screenshot of the page in the state after the failed upload: what matters is the message after the form is submitted and the photo block.

How is such a channel usually set up in a small early-stage product? Go through the viable options for exactly these conditions, their cost for the owner and for the developer, and recommend a setup that is reasonable to start with. If the recommendation depends on a fact missing from the description, name that fact separately.
```

Why the example works:

- The first sentence immediately names what needs to be decided without proposing a solution.
- The context is limited to what affects the choice: product type, user, phone, lack of support.
- The existing system is described through its capabilities and gaps, not its code.
- The abstract problem is demonstrated by a real case.
- The general problem is stated separately after the case, so the recipient does not have to guess why the example matters.
- The constraints rule out advice that is technically correct but unsuitable for a small team.
- The attachment has a specific purpose.
- The final question asks for options, their cost and a recommendation under the stated conditions, rather than open-ended discussion.
- No button, form, support chat, widget or other candidate solution is included in the text.

## The same question, written poorly

```text
I want to add a "Report a problem" button to the dashboard, probably better a floating one at the bottom right, so the user can write to us at any moment. I am thinking of opening a modal with a text field and automatically attaching the URL, browser info and the latest errors.

Right now we have an ErrorLogger and an image upload handler. Recently there was a problem: an image somehow was not saved, although the API answered 200. We could also connect Sentry or send everything to the developer in Telegram.

How is it better to implement the button and which fields to add to the form? Maybe there is a better option?
```

Specific flaws:

- The first line already contains a solution. The recipient is asked to improve the button rather than solve the original problem.
- The text includes several of the author's own options: a floating button, modal, automatic data collection, Sentry, Telegram. The answer will almost inevitably start comparing them.
- The product and user are missing. It is unclear who reports the problem and how technical that person is.
- The main constraint is missing - there is no dedicated support.
- The real case is reduced to a technical symptom. It does not show that the user saw a success indication, did not get the photo and left.
- Internal component names take up space but do not help choose a product process.
- There is no explanation of why ordinary logs are insufficient.
- Neither the attachment's role nor the observed interface state itself is given.
- The final question is split in two: first the already chosen button and its fields, then vague permission to suggest something else.
- The recipient may answer the written question well and still fail to answer the real one.
