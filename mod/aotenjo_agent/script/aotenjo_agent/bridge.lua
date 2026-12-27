local json = require("aotenjo_agent.json")
local menus = require("aotenjo_agent.menus")
local search = require("aotenjo_agent.search")
local inventory = require("aotenjo_agent.inventory")
local knowledge = require("aotenjo_agent.knowledge")
local observations = require("aotenjo_agent.observations")
local M = {}
local File, Directory, Path = CS.System.IO.File, CS.System.IO.Directory, CS.System.IO.Path
local dir = Path.Combine(Path.Combine(Path.GetTempPath(), "AotenjoAgent"), "bridge-v1")
local session = CS.System.Guid.NewGuid():ToString("N")
local revision, fingerprint = 0, nil
local pending, last_action = nil, nil
local receipts = {}
local initialized, last_error = false, nil
local function log(message)
    CS.Aotenjo.Logger.Log("[aotenjo_agent] " .. tostring(message))
end
function M.report_error(err)
    local message = tostring(err)
    if message ~= last_error then
        CS.Aotenjo.Logger.LogError("[aotenjo_agent] " .. message)
        last_error = message
    end
end
local function fail(code, message) error({ code = code, message = message }, 0) end
local function wall_ms()
    return CS.System.DateTimeOffset.UtcNow:ToUnixTimeMilliseconds()
end
local function audit(id, kind, status)
    local ok, err = pcall(function()
        local path = Path.Combine(dir, "actions.jsonl")
        local old = Path.Combine(dir, "actions.previous.jsonl")
        if File.Exists(path) and CS.System.IO.FileInfo(path).Length >= 1048576 then
            if File.Exists(old) then File.Delete(old) end
            File.Move(path, old)
        end
        local line = json.encode({ time_ms = wall_ms(), session = session, revision = revision,
            request_id = id, kind = kind, status = status })
        File.AppendAllText(path, line .. "\r\n")
    end)
    if not ok then log("Audit write failed: " .. tostring(err)) end
    return ok
end
local function list_count(list) return list and list.Count or 0 end
local function manager() return CS.GameManager.Instance end
local function identity(tile)
    return CS.System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(tile)
end
local function tile_entry(container, index, settled, player)
    local tile = container.tile
    if tile == nil then error("hand container has no tile") end
    local details = observations.tile(tile, player)
    return {
        properties = details.properties, red = details.red, debuffed = details.debuffed,
        id = tostring(index) .. ":" .. tostring(identity(tile)),
        name = tile:ToString(), category = tostring(tile:GetCategory()),
        order = tile:GetOrder(), base_fu = tile:GetBaseFu(),
        selected = not settled and container.selected == true
    }, tile
end
local function artifact_names(player)
    local result = json.array()
    local artifacts = player:GetArtifacts()
    for i = 0, list_count(artifacts) - 1 do
        local ok, name = pcall(function() return artifacts[i]:GetNameKey() end)
        result[#result + 1] = ok and tostring(name) or "unknown"
    end
    return result
end
local function progress(player)
    return { stage = player.CurrentPlayingStage, discards = player.DiscardLeft,
        score = player.CurrentAccumulatedScore }
end
local function hand_progressed(player)
    local current = progress(player)
    return current.stage ~= pending.before.stage or current.discards ~= pending.before.discards
        or current.score ~= pending.before.score
end
local function menu_mark(view, money, artifacts)
    return json.encode({ phase = view and view.phase or "", options = view and view.options or json.array(),
        money = money, artifacts = artifacts })
end
local function round_ready(gm, player, stage, max_stage)
    if stage ~= max_stage or gm.onCounting or gm.dragging or gm.gadgetUsing ~= nil or gm:OnOverlay() then return false end
    local control = gm.settleButtonContainer
    if not control or not control.gameObject or not control.gameObject.activeInHierarchy or not control.button then return false end
    local mode = control.mode
    local is_end = mode == 2 or tostring(mode):upper():match("^END") ~= nil
    return is_end and control.button:IsInteractable() == true
end
-- Read-only diagnostics for long-running boss presentation overlays.
local function boss_presentation()
    local ok, result = pcall(function()
        local kind = typeof(CS.BossLevelEndCutscenePlayer)
        local instance = CS.BossLevelEndCutscenePlayer.Instance
        if not instance then return nil end
        local flags = CS.System.Enum.Parse(typeof(CS.System.Reflection.BindingFlags), "Instance, NonPublic")
        local animator_field = kind:GetField("animator", flags)
        local routine_field = kind:GetField("playbackCoroutine", flags)
        if not animator_field or not routine_field then return nil end
        local routine = routine_field:GetValue(instance)
        local info = { playing = routine ~= nil, time_scale = CS.UnityEngine.Time.timeScale,
            frame = CS.UnityEngine.Time.frameCount }
        local animator = animator_field:GetValue(instance)
        if routine and animator then
            info.animator_enabled = animator.enabled == true
            info.speed = animator.speed
            info.normalized_time = animator:GetCurrentAnimatorStateInfo(0).normalizedTime
        end
        return info
    end)
    return ok and result or nil
end
local diagnostic_fields, diagnostic_at, diagnostic_cache = {}, -1, nil
local function busy_diagnostics(gm, now)
    if diagnostic_cache and now < diagnostic_at + 2 then return diagnostic_cache end
    local ok, result = pcall(function()
        local info = { panels = json.array(), canvas = json.array() }
        local flags = CS.System.Enum.Parse(typeof(CS.System.Reflection.BindingFlags), "Instance, NonPublic, Public")
        local kind = typeof(CS.GameManager)
        local function field(name)
            if diagnostic_fields[name] == nil then diagnostic_fields[name] = kind:GetField(name, flags) or false end
            return diagnostic_fields[name] and diagnostic_fields[name]:GetValue(gm) or nil
        end
        info.overlays, info.freeze_count = field("overlays"), field("Frozen")
        info.destinations = gm.destinationQueue and gm.destinationQueue.Count or 0
        for _, name in ipairs({"StarterBoostPanelObj", "PathSelectionPanelObj", "ArtifactShopPanelObj",
            "GadgetShopPanelObj", "TileDeletePanelObj", "TileAddPanelObj", "TileModifyPanelObj",
            "WastelandPanelObj", "PirateChestPanelObj", "BossInfoPanelObj", "ScarletChooseMainCategoryPanelObj",
            "MoneySettlePanelObj", "UpgradeYakuPackPanelObj", "MiniBrushPanelObj", "FishingRodPanelObj",
            "LevelViewPanelObj", "EndPanelObj", "GadgetSelectTilePanelObj", "AddFlowerPanelObj"}) do
            local o = gm[name]
            if o and o.activeSelf then info.panels[#info.panels + 1] = { name = name, hierarchy = o.activeInHierarchy == true } end
        end
        local groups = field("canvasGroups")
        if groups then
            for i = 0, groups.Count - 1 do
                local g = groups[i]
                if g then info.canvas[#info.canvas + 1] = { name = tostring(g.gameObject.name),
                    interactable = g.interactable == true, active = g.gameObject.activeInHierarchy == true } end
            end
        end
        return info
    end)
    diagnostic_cache, diagnostic_at = ok and result or { error = tostring(result) }, now
    return diagnostic_cache
end
local function snapshot(now)
    local gm = manager()
    local player = gm and gm.player or nil
    local state = {
        bridge_version = 3, protocol_version = 2, mod_version = "1.0.3", session = session, phase = "menu", can_act = false, can_skip = false,
        can_choose = false, can_inventory = false, tiles = json.array(), artifacts = json.array(), options = json.array()
    }
    local bindings_ok, bindings=pcall(observations.preview_bindings)
    if bindings_ok then state.preview_bindings=bindings end
    local inventory_ok,inventory_bindings=pcall(inventory.binding_probe)
    if inventory_ok then state.inventory_bindings=inventory_bindings end
    local ctx = { gm = gm, player = player, entries = {} }
    if gm ~= nil and player ~= nil then
        local frozen = gm:IsFrozen() or gm.onCounting or gm.dragging or gm.gadgetUsing ~= nil
        local in_round = player.inRound == true
        local stage, max_stage = player.CurrentPlayingStage, player:GetMaxPlayingStage()
        local end_ready = round_ready(gm, player, stage, max_stage)
        state.level, state.stage, state.max_stage = player.Level, stage, max_stage
        state.discards, state.money = player.DiscardLeft, player:GetMoney()
        state.score, state.target = player.CurrentAccumulatedScore, player:GetLevelTarget()
        local base_ok,base=pcall(function() return player:GetBasicLevelTarget(player.Level) end)
        if base_ok and type(base)=="number" and base>0 and base<math.huge then state.base_target=base end
        local score_ok, round_score = pcall(function()
            local score = player.RoundAccumulatedScore
            return score and { fu = score:GetFu(), fan = score:GetFan() } or nil
        end)
        if score_ok then state.round_score = round_score end
        state.play_mode, state.play_selection_mode = player.playMode, player.isPlayHandMode == true
        state.artifacts, state.boss = artifact_names(player), tostring(player.currentBossName or "")
        local menu_ok, view, actions = pcall(menus.inspect, gm, player)
        if not menu_ok then
            state.menu_error = tostring(view)
            state.active_panels = json.array()
            for _, name in ipairs({"ArtifactShopPanelObj", "GadgetShopPanelObj", "TileDeletePanelObj",
                "TileAddPanelObj", "TileModifyPanelObj", "AddFlowerPanelObj", "PathSelectionPanelObj",
                "UpgradeYakuPackPanelObj", "MoneySettlePanelObj", "EndPanelObj"}) do
                local ok, is_active = pcall(function() return gm[name] and gm[name].activeInHierarchy end)
                if ok and is_active then state.active_panels[#state.active_panels + 1] = name end
            end
            view, actions = { phase = "unsupported_event", options = json.array() }, {}
        end
        if not view then
            if not in_round then
                view = { phase = "between_rounds", options = json.array() }
            elseif end_ready then
                view, actions = menus.round_end(gm)
            elseif frozen or stage == max_stage then
                view = { phase = "busy", options = json.array() }
            elseif player.playMode ~= 0 or not player.isPlayHandMode then
                view = { phase = "unsupported_mode", options = json.array() }
            else
                view = { phase = "hand", options = json.array() }
            end
        end
        ctx.menu, ctx.actions = view, actions or {}
        ctx.mark = menu_mark(view, state.money, state.artifacts)
        local inv_ok, inv, refs = pcall(inventory.inspect, gm, player)
        if inv_ok then
            state.inventory, ctx.inventory_refs = inv, refs
            ctx.inv_mark = json.encode({ inventory = inv, money = state.money })
        else
            state.inventory_error = tostring(inv)
        end
        if pending and not pending.uncertain then
            local moved = pending.kind == "hand" and hand_progressed(player)
                or pending.kind == "menu" and ctx.mark ~= pending.before
                or pending.kind == "inventory" and ctx.inv_mark ~= nil and ctx.inv_mark ~= pending.before
            local idle = pending.kind == "hand" and (not frozen or end_ready) or
                (pending.kind == "menu" or pending.kind == "inventory") and not gm.onCounting and not gm.dragging and gm.gadgetUsing == nil
            if moved and idle and now >= pending.started + 1 then
                audit(pending.id, pending.kind, "observed")
                last_action = { id = pending.id, status = "observed" }; pending = nil
            elseif now >= pending.started + 45 then
                pending.uncertain = true
                audit(pending.id, pending.kind, "unconfirmed")
                last_action = { id = pending.id, status = "unconfirmed" }
            end
        end
        state.phase = pending and (pending.uncertain and "unconfirmed" or "busy") or view.phase
        state.options = view.options
        state.required_count = view.required_count
        state.event = view.event
        pcall(inventory.step)
        local boss_ok, boss_info = pcall(observations.boss, player)
        if boss_ok then state.boss_rules = boss_info end
        local preview_ok, preview = pcall(observations.boss_preview, player)
        if preview_ok then state.boss_preview = preview end
        state.result = view.result
        if state.phase == "busy" or state.phase == "between_rounds" or state.phase == "starter_boost" then
            local tutor = false
            pcall(function() tutor = CS.TutorialManager.Instance ~= nil and CS.TutorialManager.Instance.onTutor == true end)
            state.blockers = { frozen = gm:IsFrozen() == true, counting = gm.onCounting == true,
                dragging = gm.dragging == true, using_gadget = gm.gadgetUsing ~= nil,
                overlay = gm:OnOverlay() == true, tutorial = tutor,
                player_tutorial = player.stillInTutorial == true,
                round_end_ready = end_ready,
                starter_boost = gm.StarterBoostPanelObj ~= nil and gm.StarterBoostPanelObj.activeInHierarchy == true }
            if state.phase == "busy" and state.blockers.overlay then
                state.blockers.boss_presentation = boss_presentation()
                state.blockers.diagnostics = busy_diagnostics(gm, now)
            end
        end
        state.can_choose = not pending and not gm.onCounting and not gm.dragging
            and #state.options > 0 and next(ctx.actions) ~= nil
        local objects = gm.HandTileObjs
        if objects ~= nil then
            for i = 0, list_count(objects) - 1 do
                local container = objects[i]:GetComponent(typeof(CS.DeckTileContainer))
                if container == nil then error("hand tile container unavailable") end
                local entry, tile = tile_entry(container, i + 1, false, player)
                state.tiles[#state.tiles + 1] = entry
                ctx.entries[entry.id] = { container = container, tile = tile }
            end
        end
        state.can_act = state.phase == "hand" and in_round and stage < max_stage
            and #state.tiles >= 5 and not player.stillInTutorial and player.playMode == 0
            and player.isPlayHandMode == true
        local control = gm.settleButtonContainer
        if state.phase == "hand" and in_round and not player.stillInTutorial and control and control.button then
            local mode = control.mode
            local skip_mode = mode == 1 or tostring(mode):upper():match("^SKIP") ~= nil
            state.can_skip = skip_mode and control.canSkip == true and control.button:IsInteractable() == true
                and gm:GetSelectedTiles().Count == 0
            -- Base SkipSettle reward in Aotenjo 0.7.1.2. Effects can modify it.
            if state.can_skip then state.skip_discard_reward = 10 end
        end
        if player.stillInTutorial then state.can_choose = false end
        state.can_inventory = ctx.inventory_refs ~= nil and not pending and not gm.onCounting and
            not gm.dragging and gm.gadgetUsing == nil and not player.stillInTutorial and
            (state.phase == "hand" or state.phase == "shop" or state.phase == "gadget_shop")
        if state.can_act or state.can_choose then
            local ok, data = pcall(knowledge.read, player, state.tiles)
            if ok then state.knowledge = data else state.knowledge_error = tostring(data) end
        end
        if state.can_inventory and state.phase == "hand" then
            ctx.gadget_entries = {}
            for id, entry in pairs(ctx.entries) do ctx.gadget_entries[id] = entry end
            state.settled_tiles = json.array()
            if state.inventory and #state.inventory.gadgets > 0 then
                local objects = gm.SettledTileObjs
                for i = 0, list_count(objects) - 1 do
                    local object = objects[i]
                    if object and object.activeInHierarchy then
                        local container = object:GetComponent(typeof(CS.SpriteRendererTileContainer))
                        if container and container.tile then
                            local entry, tile = tile_entry(container, i + 1, true, player)
                            entry.id, entry.selected = "s" .. entry.id, nil
                            state.settled_tiles[#state.settled_tiles + 1] = entry
                            ctx.gadget_entries[entry.id] = { container = container, tile = tile, settled = true }
                        end
                    end
                end
            end
            local ok, err = pcall(inventory.targets, state.inventory, ctx.inventory_refs, ctx.gadget_entries, player)
            if not ok then
                state.can_inventory = false
                state.inventory_error = tostring(err)
            end
        end
    else
        local view, actions, main, menu_error = menus.main()
        if not view then
            local ok, diagnostic = pcall(function()
                local m = CS.MainMenu._instance
                local function active(o) return o ~= nil and o.activeInHierarchy == true end
                if not m then return { instance = false } end
                return { instance = true, object = active(m.gameObject), busy = m.IsBusy == true,
                    options = active(m.mainOptions), continue_button = active(m.continueButton),
                    new_button = active(m.startNewGameButton), deck_panel = active(m.deckSelectionPanel),
                    data_dialog = active(m.dataCollectionDialog), restart = CS.MainMenu.IsRestartRelayActive == true }
            end)
            if ok then state.menu_diagnostics = diagnostic end
        end
        state.menu_error = menu_error
        ctx.menu, ctx.actions, ctx.main = view, actions or {}, main
        ctx.mark = menu_mark(view, 0, state.artifacts)
        if pending and not pending.uncertain and pending.kind == "menu" and
            ctx.mark ~= pending.before and now >= pending.started + 1 then
            audit(pending.id, pending.kind, "observed")
            last_action = { id = pending.id, status = "observed" }; pending = nil
        elseif pending and not pending.uncertain and now >= pending.started + 45 then
            pending.uncertain = true; audit(pending.id, pending.kind, "unconfirmed"); last_action = { id = pending.id, status = "unconfirmed" }
        end
        state.phase = pending and (pending.uncertain and "unconfirmed" or "busy") or (view and view.phase or "menu")
        state.options = view and view.options or json.array()
        state.can_choose = not pending and view ~= nil and next(ctx.actions) ~= nil
    end
    if last_action then state.last_action = last_action end
    local current = json.encode(state)
    if current ~= fingerprint then revision = revision + 1; fingerprint = current end
    state.revision = revision
    return state, ctx
end
local function validate(state, request_session, request_revision, permission)
    if request_session ~= session then fail("SESSION_CHANGED", "Read state again.") end
    if tonumber(request_revision) ~= state.revision then fail("STALE_STATE", "Read state again.") end
    if not state[permission] then fail("NOT_INTERACTABLE", "The game is not ready for this action.") end
end
local function parse_ids(value)
    local ids, seen = {}, {}
    if value == "" then return ids end
    for id in (value .. ","):gmatch("(.-),") do
        if not id:match("^%d+:%-?%d+$") or seen[id] then
            fail("INVALID_TARGET", "Tile IDs must be unique IDs from the latest state.")
        end
        ids[#ids + 1], seen[id] = id, true
    end
    return ids
end
local function invoke(id, now, kind, before, action)
    if not audit(id, kind, "intent") then fail("AUDIT_UNAVAILABLE", "Cannot record action intent.") end
    local previous = last_action
    pending = { id = id, started = now, kind = kind, before = before }
    last_action = { id = id, status = "accepted" }
    local ok, result = pcall(action)
    if not ok then
        log("Native action failed (" .. kind .. "): " .. tostring(result))
        pending.uncertain = true
        audit(id, kind, "unconfirmed")
        last_action = { id = id, status = "unconfirmed" }
        fail("ACTION_UNCERTAIN", "The native action raised an error. Check state and receipt before retrying.")
    end
    if result == false then
        pending, last_action = nil, previous
        audit(id, kind, "rejected")
        fail("ACTION_REJECTED", "The game rejected this action.")
    end
    audit(id, kind, "submitted")
end
local function play(ctx, ids, id, now)
    local gm, player = ctx.gm, ctx.player
    if player.playMode ~= 0 or not player.isPlayHandMode then
        fail("UNSUPPORTED_MODE", "Normal play mode is required.")
    end
    if #ids < 5 or #ids > 6 then fail("INVALID_TARGET", "Five or six tiles are required.") end
    local tiles = CS.System.Collections.Generic.List(CS.Aotenjo.Tile)()
    local selected = {}
    for _, tile_id in ipairs(ids) do
        local entry = ctx.entries[tile_id]
        if not entry then fail("INVALID_TARGET", "Tile is no longer in the hand.") end
        selected[#selected + 1] = entry; tiles:Add(entry.tile)
    end
    local hand = CS.Aotenjo.Hand(tiles)
    local permutations = hand:GetPerms(player, player.playMode, nil)
    if permutations == nil or permutations.Count == 0 then
        fail("INVALID_COMBINATION", "The game does not recognize this selection.")
    end
    invoke(id, now, "hand", progress(player), function()
        gm:DeselectAllTiles()
        for _, entry in ipairs(selected) do
            gm:OnTileContainerClicked(entry.container, false)
            if not entry.container.selected then
                gm:DeselectAllTiles()
                return false
            end
        end
        if gm:GetSelectedTiles().Count ~= #selected then
            gm:DeselectAllTiles()
            return false
        end
        gm:OnSettle()
        return true
    end)
end
local function discard(ctx, ids, id, now)
    if #ids ~= 1 then fail("INVALID_TARGET", "Discard one tile at a time.") end
    local entry = ctx.entries[ids[1]]
    if not entry then fail("INVALID_TARGET", "Tile is no longer in the hand.") end
    if ctx.player.DiscardLeft <= 0 then fail("NO_DISCARDS", "No discards remain.") end
    invoke(id, now, "hand", progress(ctx.player), function() ctx.gm:OnTileContainerClicked(entry.container, true) end)
end
local function process(id, request, now)
    local lines = {}
    for line in (request .. "\n"):gmatch("(.-)\n") do lines[#lines + 1] = line:gsub("\r$", "") end
    local op = lines[2]
    if lines[1] == "AOTENJO/1" then
        if op ~= "state" then fail("BAD_PROTOCOL", "Legacy protocol permits state reads only.") end
    elseif lines[1] == "AOTENJO/2" then
        local deadline = tonumber(lines[6])
        local ok, current = pcall(wall_ms)
        if not ok then fail("CLOCK_UNAVAILABLE", "Cannot validate request deadline.") end
        if not deadline or deadline ~= math.floor(deadline) or deadline > current + 120000 then
            fail("BAD_REQUEST", "Invalid request deadline.")
        end
        if current > deadline then fail("REQUEST_EXPIRED", "Request expired before execution.") end
    else fail("BAD_PROTOCOL", "Unsupported protocol.") end
    local state, ctx = snapshot(now)
    if op == "state" then return { request_id = id, ok = true, state = state } end
    if op == "analyze" then
        validate(state, lines[3], lines[4], "can_act")
        local focus = lines[5] or ""
        if focus ~= "" and focus ~= "epic" and focus ~= "legendary" and focus ~= "impossible" and
            focus ~= "transformed_honors" and focus ~= "altered_hand" and focus ~= "aka" then
            fail("BAD_REQUEST", "Invalid achievement focus.")
        end
        local job, code, message = search.start(id, state, ctx, focus)
        if not job then fail(code, message) end
        return { request_id = id, ok = true, analysis = job }
    end
    if op == "analysis" or op == "cancel" then
        local job_id = lines[5] or ""
        if #job_id ~= 32 or not job_id:match("^[0-9a-f]+$") then fail("BAD_REQUEST", "Invalid analysis ID.") end
        local job = op == "cancel" and search.cancel(job_id) or search.status(job_id)
        if not job then fail("UNKNOWN_ANALYSIS", "Analysis is no longer available.") end
        return { request_id = id, ok = true, analysis = job }
    end
    if op == "resync" then
        if lines[3] ~= session or tonumber(lines[4]) ~= state.revision then fail("STALE_STATE", "Read state again.") end
        if not pending or not pending.uncertain then fail("NOT_UNCERTAIN", "No unconfirmed action.") end
        if (not ctx.gm and not ctx.main) or (ctx.gm and (ctx.gm.onCounting or ctx.gm.dragging)) or
            (pending.kind == "hand" and (not ctx.gm or ctx.gm:IsFrozen())) then
            fail("NOT_INTERACTABLE", "Wait for the game to finish its animation.")
        end
        if not audit(id, "resync", "intent") then fail("AUDIT_UNAVAILABLE", "Cannot record resync.") end
        pending = nil; last_action = { id = id, status = "resynced" }
        audit(id, "resync", "resynced")
    elseif op == "inventory" then
        validate(state, lines[3], lines[4], "can_inventory")
        local action, index, target = (lines[5] or ""):match("^([a-z_]+):(%d+):?(.*)$")
        if action == "use_gadget" and state.phase ~= "hand" then fail("NOT_INTERACTABLE", "Use gadgets during a hand.") end
        local fn, code = inventory.execute(ctx, action, index, target)
        if not fn then fail(code or "INVALID_TARGET", "Invalid inventory action or target.") end
        invoke(id, now, "inventory", ctx.inv_mark, fn)
    elseif op == "choose" then
        validate(state, lines[3], lines[4], "can_choose")
        local choice = lines[5] or ""
        local action = ctx.actions[choice]
        if not action then fail("INVALID_CHOICE", "Choice is no longer available.") end
        for _, option in ipairs(state.options) do
            if option.id == choice and option.affordable == false then fail("NO_MONEY", "Insufficient money.") end
        end
        invoke(id, now, "menu", ctx.mark, action)
    elseif op == "skip" then
        validate(state, lines[3], lines[4], "can_skip")
        invoke(id, now, "hand", progress(ctx.player), function() ctx.gm:OnSkip(); return true end)
    elseif op == "play" or op == "discard" then
        validate(state, lines[3], lines[4], "can_act")
        local ids = parse_ids(lines[5] or "")
        if op == "play" then play(ctx, ids, id, now) else discard(ctx, ids, id, now) end
    else
        fail("UNKNOWN_ACTION", "Unsupported operation.")
    end
    local ok, current = pcall(snapshot, now)
    return { request_id = id, ok = true, accepted = true, state = ok and current or nil }
end
function M.step(now) search.step(now, snapshot) end
function M.poll(now)
    if not initialized then Directory.CreateDirectory(dir); initialized = true; log("IPC ready: " .. dir .. " session=" .. session) end
    local requests = Directory.GetFiles(dir, "*.req")
    for i = 0, requests.Length - 1 do
        local path = requests[i]
        local id = Path.GetFileNameWithoutExtension(path)
        if id and #id == 32 and id:match("^[0-9a-f]+$") then
            local response_path = Path.Combine(dir, id .. ".res")
            if File.Exists(response_path) then
                File.Delete(path)
            else
                if not receipts[id] then
                    local ok, result = pcall(function()
                        if CS.System.IO.FileInfo(path).Length > 8192 then fail("BAD_REQUEST", "Request is too large.") end
                        return process(id, File.ReadAllText(path), now)
                    end)
                    if ok then receipts[id] = result else
                        local detail = type(result) == "table" and result
                            or { code = "BRIDGE_ERROR", message = tostring(result) }
                        receipts[id] = { request_id = id, ok = false, error = detail }
                    end
                end
                local temporary = response_path .. ".tmp"
                File.WriteAllText(temporary, json.encode(receipts[id]))
                File.Move(temporary, response_path); File.Delete(path); receipts[id] = nil
            end
        end
    end
    last_error = nil
end
return M

