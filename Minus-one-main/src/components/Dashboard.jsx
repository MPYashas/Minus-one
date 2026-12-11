import React from "react";
import ArchView from "./views/ArchView";

export default function Dashboard({ data, onOpenFile, onNavigate }) {
  return (
    <ArchView
      data={data}
      defaultTab="architecture"
      onOpenFile={onOpenFile}
      onNavigate={onNavigate}
    />
  );
}
