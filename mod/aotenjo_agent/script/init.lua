local function log(message)
    CS.Aotenjo.Logger.Log("[aotenjo_agent] " .. tostring(message))
end

function init()
    local ok, err = pcall(function()
        local util = require("xlua.util")
        local bridge = require("aotenjo_agent.bridge")
        local routine = util.cs_generator(function()
            local next_poll = 0
            while true do
                local now = CS.UnityEngine.Time.realtimeSinceStartup
                if now >= next_poll then
                    next_poll = now + 0.1
                    local success, problem = pcall(bridge.poll, now)
                    if not success then bridge.report_error(problem) end
                end
                local stepped, problem = pcall(bridge.step, now)
                if not stepped then bridge.report_error(problem) end
                coroutine.yield(nil)
            end
        end)
        CS.Aotenjo.ModManager.Instance:StartCoroutine(routine)
        log("bridge coroutine started")
    end)
    if not ok then
        CS.Aotenjo.Logger.LogError("[aotenjo_agent] initialization failed: " .. tostring(err))
    end
end

