"use client";

import { useState, useEffect, useTransition } from "react";
import { Folder, Plus, Search, Loader2, Trash2, CheckCircle2, Users, X } from "lucide-react";
import Link from "next/link";
import { getProjects, createProject, deleteProject } from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function ProjectPage() {
  const { t } = useAppPrefs();
  const [projects, setProjects] = useState<any[]>([]);
  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [projectName, setProjectName] = useState("");

  const fetchProjects = async () => {
    setIsLoadingFetch(true);
    const data = await getProjects();
    setProjects(data);
    setIsLoadingFetch(false);
  };

  useEffect(() => {
    fetchProjects();
  }, []);

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectName.trim()) return;

    startTransition(async () => {
      await createProject(projectName);
      await fetchProjects();
      setProjectName("");
      setIsModalOpen(false);
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("project.confirmDelete"))) {
      startTransition(async () => {
        await deleteProject(id);
        await fetchProjects();
      });
    }
  };

  const ProjectCard = ({ project }: { project: any }) => {
    const totalTasks = project.tasks.length;
    const doneTasks = project.tasks.filter((item: any) => item.status === "DONE").length;
    const progress = totalTasks === 0 ? 0 : Math.round((doneTasks / totalTasks) * 100);
    type ProjectPerson = { id: string; name?: string | null; avatar?: string | null };
    const people: ProjectPerson[] = [
      project.owner as ProjectPerson | undefined,
      ...((project.members || []) as Array<{ user?: ProjectPerson | null }>).map((m) => m.user),
    ]
      .filter((u): u is ProjectPerson => Boolean(u && u.id))
      .filter((u, idx, arr) => arr.findIndex((x) => x.id === u.id) === idx);
    const visiblePeople = people.slice(0, 4);
    const extraPeople = Math.max(0, people.length - visiblePeople.length);

    return (
      <Link
        href={`/dashboard/project/${project.id}`}
        className={`bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 flex flex-col hover:border-planetary/50 dark:hover:border-blue-500/50 hover:shadow-md transition-all group cursor-pointer block ${
          isPending ? "opacity-50" : ""
        }`}
      >
        <div className="flex justify-between items-start mb-4">
          <div className="w-12 h-12 bg-sky/20 dark:bg-blue-950/60 rounded-2xl flex items-center justify-center text-planetary dark:text-blue-400">
            <Folder className="w-6 h-6" fill="currentColor" />
          </div>
          <div className="flex items-center gap-2">
            {visiblePeople.length > 0 && (
              <div className="flex items-center -space-x-2">
                {visiblePeople.map((person) => (
                  <div
                    key={person.id}
                    title={person.name || t("common.member")}
                    className="w-7 h-7 rounded-full border-2 border-white dark:border-[#111827] bg-planetary/15 dark:bg-blue-950 text-planetary dark:text-blue-300 flex items-center justify-center text-[10px] font-extrabold overflow-hidden shadow-2xs"
                  >
                    {person.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={person.avatar}
                        alt={person.name || ""}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      (person.name || "?").charAt(0).toUpperCase()
                    )}
                  </div>
                ))}
                {extraPeople > 0 && (
                  <div className="w-7 h-7 rounded-full border-2 border-white dark:border-[#111827] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center text-[10px] font-extrabold">
                    +{extraPeople}
                  </div>
                )}
              </div>
            )}
            {project.role === "OWNER" && (
              <button
                onClick={(e) => {
                  e.preventDefault();
                  handleDelete(project.id);
                }}
                className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg mb-1 line-clamp-1">
          {project.name}
        </h3>
        <div className="flex items-center gap-3 text-xs font-semibold text-galaxy/55 dark:text-slate-400 mb-6 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold tracking-wider uppercase ${
              project.role === "OWNER"
                ? "bg-planetary/10 dark:bg-blue-950/60 text-planetary dark:text-blue-300"
                : project.role === "EDITOR"
                ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            }`}
          >
            {project.role}
          </span>
          <span className="flex items-center gap-1">
            <Users className="w-3.5 h-3.5" /> {project.members.length + 1} {t("common.member")}
          </span>
          <span className="flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> {totalTasks} {t("common.tasks")}
          </span>
        </div>

        <div className="mt-auto">
          <div className="flex justify-between text-xs font-bold text-galaxy/55 dark:text-slate-400 mb-2">
            <span>{t("common.progress")}</span>
            <span
              className={
                progress === 100
                  ? "text-emerald-500 dark:text-emerald-400"
                  : "text-planetary dark:text-blue-400"
              }
            >
              {progress}%
            </span>
          </div>
          <div className="h-2 w-full bg-venus/30 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-1000 ${
                progress === 100 ? "bg-emerald-500" : "bg-planetary dark:bg-blue-500"
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </Link>
    );
  };

  return (
    <div className="p-8 h-full max-w-7xl mx-auto flex flex-col relative overflow-y-auto">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4 shrink-0">
        <div>
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-1">
            {t("project.title")}
          </h1>
          <p className="text-galaxy/60 dark:text-slate-400 text-sm">{t("project.subtitle")}</p>
        </div>
        <div className="flex gap-3 w-full md:w-auto">
          <div className="relative w-full md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-galaxy/40 dark:text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t("project.searchPlaceholder")}
              className="w-full bg-white dark:bg-[#111827] border border-venus/50 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-planetary dark:focus:border-blue-500 shadow-sm"
            />
          </div>
          <button
            onClick={() => setIsModalOpen(true)}
            className="bg-planetary dark:bg-blue-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors flex items-center shadow-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-2" /> {t("project.newBtn")}
          </button>
        </div>
      </div>

      {/* GRID PROJECT */}
      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-planetary dark:text-blue-400 animate-spin" />
        </div>
      ) : (
        <>
          {filteredProjects.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center mt-20">
              <div className="w-24 h-24 bg-white dark:bg-[#111827] rounded-full flex items-center justify-center mb-6 shadow-sm border border-venus/30 dark:border-slate-800">
                <Folder className="w-10 h-10 text-galaxy/25 dark:text-slate-500" />
              </div>
              <h2 className="text-xl font-extrabold text-galaxy dark:text-slate-100 mb-2">
                {t("project.emptyTitle")}
              </h2>
              <p className="text-galaxy/55 dark:text-slate-400 text-sm mb-6 max-w-sm">
                {t("project.emptyDesc")}
              </p>
              <button
                onClick={() => setIsModalOpen(true)}
                className="bg-planetary dark:bg-blue-600 text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors flex items-center shadow-md cursor-pointer"
              >
                <Plus className="w-4 h-4 mr-2" /> {t("project.emptyCta")}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pb-10">
              {filteredProjects.map((proj) => (
                <ProjectCard key={proj.id} project={proj} />
              ))}
            </div>
          )}
        </>
      )}

      {/* MODAL PROJECT BARU */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-transparent dark:border-slate-800 w-full max-w-sm rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8">
            <button
              onClick={() => setIsModalOpen(false)}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-6">
              {t("project.modalTitle")}
            </h3>
            <form onSubmit={handleCreateProject} className="space-y-5">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {t("project.fieldName")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={t("project.placeholderName")}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-medium"
                />
              </div>
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-planetary dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}
                  {t("project.saveBtn")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
