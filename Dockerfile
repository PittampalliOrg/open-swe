FROM langchain/langgraphjs-api:20
ADD . /deps/open-swe
ENV LANGSERVE_GRAPHS='{"coding":"./apps/open-swe-v2/src/agent.ts:agent"}'
WORKDIR /deps/open-swe
RUN yarn install
RUN (test ! -f /api/langgraph_api/js/build.mts && echo "Prebuild script not found, skipping") || tsx /api/langgraph_api/js/build.mts
