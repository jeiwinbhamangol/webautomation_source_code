import React, { useEffect } from "react";

import InteractableDevice from "../device-and-device-elements/InteractableDevice";
import { getCommandExamples } from "../../helpers/commandExample";
import { useDeviceContext } from "../../context/DeviceContext";
import { Spinner } from "../design-system/spinner";

const InteractPageLayout = () => {
  const {
    isLoading,
    deviceScreen,
    inspectedElement,
    setInspectedElement,
  } = useDeviceContext();

  // When an element is clicked (inspected), auto-send the first Tap command to the server
  useEffect(() => {
    if (!inspectedElement || !deviceScreen) return;

    const examples = getCommandExamples(deviceScreen, inspectedElement)
      .filter((ex) => ex.status === "available" && ex.title.startsWith("Tap"));

    if (examples.length > 0) {
      const firstTapCommand = examples[0].content;

      fetch("/api/save-command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: firstTapCommand }),
      }).catch((err) => console.error("Failed to save command:", err));
    }

    // Clear the inspected element immediately (no popup)
    setInspectedElement(null);
  }, [inspectedElement, deviceScreen, setInspectedElement]);

  if (isLoading)
    return (
      <div className="flex items-center justify-center h-full">
        <Spinner size="32" />
      </div>
    );

  if (!deviceScreen) return null;

  return (
    <div className="flex h-full w-full overflow-hidden bg-white dark:bg-slate-900">
      <div className="flex-1 flex items-center justify-center h-full w-full">
        <InteractableDevice />
      </div>
    </div>
  );
};

export default InteractPageLayout;
