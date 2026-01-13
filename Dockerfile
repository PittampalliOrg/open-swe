FROM langchain/langgraphjs-api:20
ADD . /deps/open-swe
ENV LANGSERVE_GRAPHS='{"programmer":"./apps/open-swe/src/graphs/programmer/index.ts:graph","planner":"./apps/open-swe/src/graphs/planner/index.ts:graph","manager":"./apps/open-swe/src/graphs/manager/index.ts:graph"}'
WORKDIR /deps/open-swe
RUN yarn install
RUN (test ! -f /api/langgraph_api/js/build.mts && echo "Prebuild script not found, skipping") || tsx /api/langgraph_api/js/build.mts
