"use client";

import type { AppId } from "@/lib/apps";
import Dashboard from "./Dashboard";
import Workspaces from "./Workspaces";
import Crm from "./Crm";
import Erp from "./Erp";
import Code from "./Code";
import Terminal from "./Terminal";
import Files from "./Files";
import Notes from "./Notes";
import Calendar from "./Calendar";
import Settings from "./Settings";
import Diagrammes from "./Diagrammes";
import Maquettes from "./Maquettes";
import Mail from "./Mail";
import Atelier from "./Atelier";
import DevPanel from "./DevPanel";

export function AppView({ appId }: { appId: AppId; winId: string }) {
  switch (appId) {
    case "dashboard":
      return <Dashboard />;
    case "workspaces":
      return <Workspaces />;
    case "crm":
      return <Crm />;
    case "erp":
      return <Erp />;
    case "code":
      return <Code />;
    case "terminal":
      return <Terminal />;
    case "files":
      return <Files />;
    case "notes":
      return <Notes />;
    case "calendar":
      return <Calendar />;
    case "settings":
      return <Settings />;
    case "diagrammes":
      return <Diagrammes />;
    case "maquettes":
      return <Maquettes />;
    case "mail":
      return <Mail />;
    case "production":
      // specs/069 : l'id stable `production` rend désormais l'Atelier ;
      // l'ancien hub reste accessible dans l'onglet « Activité ».
      return <Atelier />;
    case "dev":
      return <DevPanel />;
    default:
      return null;
  }
}
