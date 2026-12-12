"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { CreateProjectSchema } from "@aegislease/shared";
import { useConsole } from "@/components/console/console-context";
import { LifecycleAction } from "@/components/console/lifecycle-dialog";
import { PageHeader } from "@/components/console/section-page";
import { fieldClass } from "@/components/console/ui";
import { apiFetch } from "@/lib/api";

export default function Page() {
  const { activeProject, canManage, setOverlay } = useConsole();
  return <>
    <PageHeader id="project" />
    {!canManage ? <p>Only workspace admins and owners can change these settings.</p>
      : activeProject ? <ProjectSettings key={activeProject.id + activeProject.name} project={activeProject} />
      : <Button size="sm" onPress={() => setOverlay("newProject")}>Create project</Button>}
  </>;
}

function ProjectSettings({ project }: { project: { id: string; name: string } }) {
  const { reloadProjects, notify } = useConsole();
  const [name, setName] = useState(project.name);
  const [saving, setSaving] = useState(false);
  const path = `/api/projects/${project.id}`;
  const valid = CreateProjectSchema.shape.name.safeParse(name).success;
  async function rename() {
    setSaving(true);
    try {
      await apiFetch(path, { method: "PATCH", body: JSON.stringify({ name }) });
      await reloadProjects();
      notify("ok", "Project renamed");
    } catch (err) { notify("err", (err as Error).message); }
    finally { setSaving(false); }
  }
  return <div className="space-y-8">
    <form className="console-card flex flex-wrap items-end gap-3 p-4" onSubmit={e => {
      e.preventDefault();
      if (valid && !saving && name.trim() !== project.name) void rename();
    }}>
      <label className="flex-1 basis-64">Rename project
        <input value={name} onChange={e => setName(e.target.value)} maxLength={64} className={`${fieldClass} mt-2`} />
      </label>
      <Button type="submit" variant="secondary" size="sm" isDisabled={!valid || saving || name.trim() === project.name}>Save</Button>
      {!valid && <p role="alert" className="w-full">Use 2–64 letters, numbers, hyphens or underscores.</p>}
    </form>
    <section>
      <h2 className="mb-3 font-semibold">Danger zone</h2>
      <LifecycleAction label="Delete project" name={project.name}
        description="Permanently remove this project, its secrets, environments, connectors and service tokens. Workspace audit history stays available."
        onConfirm={async () => {
          await apiFetch(path, { method: "DELETE" });
          await reloadProjects();
          notify("ok", "Project deleted");
        }} />
    </section>
  </div>;
}
