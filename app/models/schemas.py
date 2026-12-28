from typing import Any

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator


MAX_GRAPH_NODES = 5_000
MAX_GRAPH_EDGES = 10_000


class Node(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=2048)
    label: str = Field(min_length=1, max_length=512)
    type: str = Field(min_length=1, max_length=64)
    metadata: dict[str, Any] = Field(default_factory=dict)


class Edge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str = Field(min_length=1, max_length=2048)
    target: str = Field(min_length=1, max_length=2048)
    type: str = Field(min_length=1, max_length=64)
    weight: int = Field(default=1, ge=1, le=1_000_000)
    metadata: dict[str, Any] = Field(default_factory=dict)


class Graph(BaseModel):
    nodes: list[Node] = Field(max_length=MAX_GRAPH_NODES)
    edges: list[Edge] = Field(max_length=MAX_GRAPH_EDGES)


class AnalysisResult(BaseModel):
    architecture_map: Graph
    dependency_graph: Graph
    knowledge_graph: Graph
    summary: dict[str, Any]


class UploadResponse(BaseModel):
    session_id: str


class GithubUrlRequest(BaseModel):
    github_url: HttpUrl

    @field_validator("github_url", mode="before")
    @classmethod
    def validate_url_length(cls, value):
        if len(str(value)) > 2048:
            raise ValueError("GitHub URL must be 2,048 characters or fewer.")
        return value


class WorkflowNode(BaseModel):
    id: str = Field(min_length=1, max_length=256)
    type: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=512)
    file: str | None = Field(default=None, max_length=1024)
    line_start: int | None = None
    line_end: int | None = None
    function: str | None = Field(default=None, max_length=512)
    module: str | None = Field(default=None, max_length=512)
    is_cross_module: bool = False
    is_external: bool = False
    abstraction_level: str = "detail"
    depth: int = 0
    inputs: list[str] = Field(default_factory=list)
    outputs: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class WorkflowEdge(BaseModel):
    id: str = Field(min_length=1, max_length=256)
    source: str = Field(min_length=1, max_length=256)
    target: str = Field(min_length=1, max_length=256)
    type: str = Field(min_length=1, max_length=64)
    label: str = ""


class DataFlowStep(BaseModel):
    step: int
    node_id: str
    operation: str
    inputs: list[str] = Field(default_factory=list)
    outputs: list[str] = Field(default_factory=list)
    file: str | None = None
    line_start: int | None = None
    line_end: int | None = None


class WorkflowSummary(BaseModel):
    id: str
    name: str
    entry_point: str
    entry_kind: str
    file: str
    line_start: int
    line_end: int
    language: str
    module: str
    node_count: int
    edge_count: int
    functions_involved: int
    calls_count: int
    has_branches: bool = False
    has_loops: bool = False
    has_exceptions: bool = False
    truncated: bool = False
    description: str = ""


class WorkflowDetail(WorkflowSummary):
    nodes: list[WorkflowNode]
    edges: list[WorkflowEdge]
    data_flows: list[DataFlowStep] = Field(default_factory=list)
    involved_functions: list[dict[str, Any]] = Field(default_factory=list)
    analysis_note: str


class WorkflowListResponse(BaseModel):
    session_id: str
    repo_name: str
    languages: list[str] = Field(default_factory=list)
    total_workflows: int
    total_functions_involved: int
    workflows: list[WorkflowSummary]
    analysis_note: str
    diagnostics: list[dict[str, str]] = Field(default_factory=list)


class WorkflowNodeDetailResponse(BaseModel):
    node: WorkflowNode
    workflow_id: str
    workflow_name: str
    snippet: list[dict[str, Any]] = Field(default_factory=list)
    incoming_edges: list[WorkflowEdge] = Field(default_factory=list)
    outgoing_edges: list[WorkflowEdge] = Field(default_factory=list)
    related_workflows: list[dict[str, str]] = Field(default_factory=list)
    analysis_note: str


class DataFlowNode(BaseModel):
    id: str = Field(min_length=1, max_length=512)
    type: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=256)
    variable: str | None = None
    version: int = 1
    operation: str | None = None
    transform_kind: str | None = None
    file: str | None = None
    line_start: int | None = None
    line_end: int | None = None
    col_start: int | None = None
    col_end: int | None = None
    function: str | None = None
    module: str | None = None
    symbol_id: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class DataFlowEdge(BaseModel):
    id: str = Field(min_length=1, max_length=512)
    source: str = Field(min_length=1, max_length=512)
    target: str = Field(min_length=1, max_length=512)
    type: str = Field(min_length=1, max_length=64)
    label: str = ""
    file: str | None = None
    line: int | None = None


class DataFlowSummaryResponse(BaseModel):
    session_id: str
    repo_name: str
    total_nodes: int
    total_edges: int
    cross_function_edges: int
    functions: list[dict[str, Any]] = Field(default_factory=list)
    files: list[dict[str, Any]] = Field(default_factory=list)
    diagnostics: list[dict[str, str]] = Field(default_factory=list)


class DataFlowGraphResponse(BaseModel):
    scope: str
    target: str | None = None
    nodes: list[DataFlowNode] = Field(default_factory=list)
    edges: list[DataFlowEdge] = Field(default_factory=list)
