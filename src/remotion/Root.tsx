import React from "react";
import { Composition, type CalculateMetadataFunction } from "remotion";
import { Main } from "./Main";
import type { CompositionProps } from "../lib/types";
import { newProject } from "../lib/defaults";
import { projectDuration } from "../lib/timeline";

const calculateMetadata: CalculateMetadataFunction<CompositionProps> = ({ props }) => {
  const p = props.project;
  return {
    durationInFrames: Math.max(1, Math.round(projectDuration(p) * p.fps)),
    fps: p.fps,
    width: p.width,
    height: p.height,
  };
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="Main"
    component={Main}
    durationInFrames={90}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={{ project: newProject("demo", "Demo", "9:16"), baseUrl: "" } as CompositionProps}
    calculateMetadata={calculateMetadata}
  />
);
