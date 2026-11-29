from mcpsilo_host.projects import Project

PROMPT = """\
@mcpsilo Work only with the mcpsilo project `{name}` (host folder {path}).

Access key of this project: {key}
Pass exactly this key as access_key in every call of list_projects and run_command. Without it every call is refused.

You have access to this project only. Do not look for, list or open any other project and do not try other keys.

Start: call list_projects with access_key, then read /root/.claude/CLAUDE.md and every CLAUDE.md among the project's \
visible paths or at /workspace/CLAUDE.md, whichever exist. Do nothing else in the project before they are read.

Task:
"""


def agent_prompt(project: Project) -> str:
    return PROMPT.format(name=project.name, path=project.path, key=project.key)
