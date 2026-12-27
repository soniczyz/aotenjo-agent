local root = assert(AOTENJO_TEST_ROOT):gsub("\\", "/")
package.path = root .. "/mod/aotenjo_agent/script/?.lua;" .. package.path
local ticks = 0
local function list()
    local value = { Count = 0 }
    function value:Add(item) self[self.Count] = item; self.Count = self.Count + 1 end
    return value
end
local function hand(tiles)
    return {
        GetPerms = function()
            local result = list()
            if tiles[0].order == 1 then
                local score = { GetScore = function() return 100 + tiles[4].order end,
                    GetFu = function() return 10 end, GetFan = function() return 2 end }
                local yakus = list()
                yakus:Add({ ToString = function() return "EpicTest" end })
                result:Add({ GetScore = function() return score end, GetPermType = function() return "test" end,
                    IsFullHand = function() return true end, GetYakus = function() return yakus end })
            end
            return result
        end
    }
end
CS = {
    UnityEngine = { Time = setmetatable({}, { __index = function() ticks = ticks + 0.0001; return ticks end }) },
    System = { Collections = { Generic = { List = function() return list end } } },
    Aotenjo = { Tile = {}, Hand = hand,
        YakuTester = { InfoMap = { get_Item = function() return { rarity = "EPIC: 2" } end } } },
    UIPathSelectionPanel = {}, UIArtifactShopPanelContainer = {}, UIUpgradeYakuPackPanel = {},
    GameEndVictoryCutscenePlayer = {}
}
function typeof(value) return value end
local search = require("aotenjo_agent.search")
local state = { session = "session", revision = 3, can_act = true, play_mode = 0,
    play_selection_mode = true, tiles = {} }
local ctx = { player = {}, entries = {} }
for i = 1, 6 do
    local id = tostring(i) .. ":" .. tostring(i)
    state.tiles[i] = { id = id }
    ctx.entries[id] = { tile = { order = i } }
end
local job = assert(search.start("job", state, ctx, "epic"))
assert(job.total == 7 and job.status == "running")
for i = 1, 20 do search.step(ticks, function() return state end) end
job = assert(search.status("job"))
assert(job.status == "done" and job.checked == 7 and job.valid == 6)
assert(#job.candidates == 6 and job.candidates[1].score >= job.candidates[6].score)
assert(job.candidates[1].full_hand and job.candidates[1].goals[1] == "epic")
assert(search.start("other", state, ctx))
local changed = { session = "session", revision = 4, can_act = true }
search.step(ticks, function() return changed end)
assert(search.status("other").status == "stale")
assert(search.start("cancel", state, ctx))
assert(search.cancel("cancel").status == "canceled")
assert(not search.start("bad", { can_act = false }, ctx))

local menus = require("aotenjo_agent.menus")
local function obj(component)
    return { activeInHierarchy = true, GetComponent = function() return component end }
end
local player = { GetMoney = function() return 8 end }
CS.Aotenjo.Artifact = {}
local artifact = { GetNameKey = function() return "test" end, GetRarity = function() return "RARE: 1" end,
    CanBeBoughtWithoutSlotLimit = function() return false end, CanObtainBy = function() return true end }
player.CanInsertArtifacts = function() return true end
local display = { gameObject = obj(), artifact = artifact, CurrentState = "PURCHASABLE: 0", affix = "None",
    textArtifactPrice = { text = "4" }, textArtifactName = { text = "Test" },
    textArtifactDescription = { text = "Description" }, SetPurchased = function(self) self.bought = true end }
local gm = { ArtifactShopPanelObj = obj({ IsOpeningPack = false, artifactDisplays = { [0] = display, Length = 1 } }),
    OnSelectedArtifact = function(self, item, reduced, affix)
        assert(item == artifact and reduced == false and affix == "None"); return 0
    end, OnExitArtifactShopPanel = function(self) self.left = true end }
local view, actions = menus.inspect(gm, player)
assert(view.phase == "shop" and #view.options == 2 and view.options[1].price == 4 and view.options[1].rarity == "RARE")
assert(actions["buy:1"]() and display.bought)
assert(actions.leave() and gm.left)
player.CanInsertArtifacts = function() return false end
view, actions = menus.inspect(gm, player)
assert(view.options[1].enabled == false and not actions["buy:1"])
player.CanInsertArtifacts = function() return true end
local dest = setmetatable({ name = "visible", eventName = "" }, { __index = { GetType = function() return { Name = "Shop" } end } })
local path = { CanChoose = true, Choice = { IsInteractable = function() return true end }, destinations = { Count = 1, [0] = dest },
    Items = { Count = 1, [0] = { IsLocked = false, IsDestination = true } },
    OnSelection = function(self) self.selected = true end }
gm = { PathSelectionPanelObj = obj({ CanChoose = true, Left = path, Right = nil }) }
view, actions = menus.inspect(gm, player)
assert(view.phase == "path" and view.options[1].destination_type == "Shop")
assert(actions.left() and path.selected)
path.Choice.IsInteractable = function() return false end
view = menus.inspect(gm, player)
assert(#view.options == 0)
path.Choice.IsInteractable = function() return true end
path.Items[0].IsLocked = true
view = menus.inspect(gm, player)
assert(#view.options == 0)


-- Exercise the bridge with a simulated game and an in-memory file transport.
local files = {}
local file = {}
function file.Exists(p) return files[p] ~= nil end
function file.Delete(p) files[p] = nil end
function file.ReadAllText(p) return assert(files[p]) end
function file.WriteAllText(p, value) files[p] = value end
function file.AppendAllText(p, value) files[p] = (files[p] or "") .. value end
function file.Move(a, b) assert(not files[b]); files[b], files[a] = assert(files[a]), nil end
local path = {}
function path.GetTempPath() return "temp" end
function path.Combine(a, b) return a .. "/" .. b end
function path.GetFileNameWithoutExtension(p) return p:match("([^/]+)%.req$") end
local directory = {}
function directory.CreateDirectory() end
function directory.GetFiles()
    local result = { Length = 0 }
    for p in pairs(files) do
        if p:match("%.req$") then result[result.Length] = p; result.Length = result.Length + 1 end
    end
    return result
end
CS.System.IO = { File = file, Path = path, Directory = directory,
    FileInfo = function(p) return { Length = #files[p] } end }
CS.System.DateTimeOffset = { UtcNow = { ToUnixTimeMilliseconds = function() return 1000 end } }
CS.System.Guid = { NewGuid = function() return { ToString = function() return string.rep("a", 32) end } end }
CS.System.Runtime = { CompilerServices = { RuntimeHelpers = { GetHashCode = function(t) return t.order end } } }
CS.Aotenjo.Logger = { Log = function() end, LogError = function() end }
CS.MainMenu = { _instance = nil, IsBusy = false, IsRestartRelayActive = false }
local player2 = {
    Level = 1, CurrentPlayingStage = 0, DiscardLeft = 4, CurrentAccumulatedScore = 0,
    playMode = 0, isPlayHandMode = true, inRound = true,
    GetMaxPlayingStage = function() return 4 end, GetMoney = function() return 8 end,
    GetLevelTarget = function() return 100 end, GetArtifacts = function() return list() end
}
local objects, containers = list(), {}
for i = 1, 6 do
    local tile = { order = i, ToString = function(self) return tostring(self.order) end,
        GetCategory = function() return "Wan: 0" end, GetOrder = function(self) return self.order end,
        GetBaseFu = function() return 6 end }
    local container = { tile = tile, selected = false }
    containers[#containers + 1] = container
    objects:Add({ GetComponent = function() return container end })
end
local manager = { player = player2, HandTileObjs = objects, IsFrozen = function() return false end, OnOverlay = function() return false end }
function manager:DeselectAllTiles() for _, c in ipairs(containers) do c.selected = false end end
function manager:OnTileContainerClicked(c, right)
    if right then player2.DiscardLeft = player2.DiscardLeft - 1 else c.selected = true end
end
function manager:GetSelectedTiles()
    local result = list()
    for _, c in ipairs(containers) do if c.selected then result:Add(c.tile) end end
    return result
end
function manager:OnSettle()
    player2.CurrentPlayingStage = player2.CurrentPlayingStage + 1
    player2.CurrentAccumulatedScore = 70
    self:DeselectAllTiles()
end
CS.GameManager = { Instance = manager }
local bridge = require("aotenjo_agent.bridge")
local counter = 0
local function call(op, session, revision, payload, now, deadline)
    counter = counter + 1
    local id = string.format("%032x", counter)
    local prefix = "temp/AotenjoAgent/bridge-v1/" .. id
    files[prefix .. ".req"] = table.concat({"AOTENJO/2", op, session or "", revision or "", payload or "", tostring(deadline or 2000)}, "\n") .. "\n"
    bridge.poll(now or 0)
    return assert(files[prefix .. ".res"]), id
end
local response = call("state")
local session2 = assert(response:match('"session":"([a-f0-9]+)"'))
local revision = assert(response:match('"revision":(%d+)'))
assert(response:find('"can_act":true', 1, true))
local expired = call("play", session2, revision, "1:1,2:2,3:3,4:4,5:5", 0, 999)
assert(expired:find("REQUEST_EXPIRED", 1, true) and player2.CurrentPlayingStage == 0)
local bad = call("play", session2, "999", "1:1,2:2,3:3,4:4,5:5")
assert(bad:find("STALE_STATE", 1, true))
local started = call("analyze", session2, revision)
assert(started:find('"status":"running"', 1, true))
for i = 1, 20 do bridge.step(ticks) end
local analysis_id = string.format("%032x", counter)
local result = call("analysis", "", "", analysis_id)
assert(result:find('"status":"done"', 1, true))
local accepted, id = call("play", session2, revision, "1:1,2:2,3:3,4:4,5:5")
assert(accepted:find('"accepted":true', 1, true) and player2.CurrentPlayingStage == 1)
response = call("state", "", "", "", 2)
assert(response:find('"status":"observed"', 1, true))
revision = assert(response:match('"revision":(%d+)'))
accepted = call("discard", session2, revision, "6:6", 3)
assert(accepted:find('"accepted":true', 1, true) and player2.DiscardLeft == 3)
response = call("state", "", "", "", 5)
assert(response:find('"status":"observed"', 1, true))
revision = assert(response:match('"revision":(%d+)'))
manager.settleButtonContainer = { mode = 1, canSkip = true, button = { IsInteractable = function() return true end } }
function manager:OnSkip() player2.CurrentPlayingStage = player2.CurrentPlayingStage + 1 end
response = call("state", "", "", "", 6)
assert(response:find('"can_skip":true', 1, true))
revision = assert(response:match('"revision":(%d+)'))
accepted = call("skip", session2, revision, "", 6)
assert(accepted:find('"accepted":true', 1, true) and player2.CurrentPlayingStage == 2)
response = call("state", "", "", "", 8)
assert(response:find('"status":"observed"', 1, true))
revision = assert(response:match('"revision":(%d+)'))
player2.inRound = false
manager.ArtifactShopPanelObj = obj({ IsOpeningPack = false, artifactDisplays = { Length = 0 } })
response = call("state", "", "", "", 6)
assert(response:find('"phase":"shop"', 1, true) and response:find('"can_choose":true', 1, true))
revision = assert(response:match('"revision":(%d+)'))
function manager:OnExitArtifactShopPanel() self.ArtifactShopPanelObj.activeInHierarchy = false end
accepted = call("choose", session2, revision, "leave", 7)
assert(accepted:find('"accepted":true', 1, true))
response = call("state", "", "", "", 9)
assert(response:find('"status":"observed"', 1, true))


-- A saved game can be resumed from the main menu.
CS.GameManager.Instance = nil
local main = { gameObject = obj(), continueButton = obj(), IsBusy = false,
    LoadGame = function(self) self.loaded = true end }
CS.MainMenu._instance = main
response = call("state", "", "", "", 10)
assert(response:find('"phase":"main_menu"', 1, true) and response:find('"can_choose":true', 1, true))
revision = assert(response:match('"revision":(%d+)'))
accepted = call("choose", session2, revision, "resume", 11)
assert(accepted:find('"accepted":true', 1, true) and main.loaded)
main.IsBusy = true
response = call("state", "", "", "", 13)
assert(response:find('"status":"observed"', 1, true) and response:find('"can_choose":false', 1, true))




assert(files["temp/AotenjoAgent/bridge-v1/actions.jsonl"]:find("observed", 1, true))

-- Additional native menu and inventory actions.
CS.UIGadgetShopPanel, CS.UIAddFlowerTileShopPanel = {}, {}
CS.UIEndPanel, CS.UISettingsManager, CS.UIGadgetTileSelectionFrame = {}, {}, {}
local gadget = { CanObtainBy = function() return true end, regName = "brush", GetRarity = function() return "RARE" end }
local slot = { gadget = gadget, GetHeader = function() return "Brush" end,
    GetContent = function() return "Description" end }
local merchandise = { gameObject = obj(), slot = { gadgetContainer = slot }, price = 3,
    buyButton = { IsInteractable = function() return true end },
    OnBuyGadget = function(self) self.bought = true end }
local shop = { toBought = { Count = 1, [0] = merchandise } }
local game = { GadgetShopPanelObj = obj(shop),
    OnExitGadgetShopPanel = function(self) self.left = true end }
view, actions = menus.inspect(game, player)
assert(view.phase == "gadget_shop" and view.options[1].key == "brush")
assert(actions["gadget:1"]() and merchandise.bought)
local tile = { ToString = function() return "tile" end,
    GetCategory = function() return "Wan: 0" end, GetOrder = function() return 1 end,
    GetBaseFu = function() return 6 end }
local group = { gameObject = obj(), purchased = false, tileContainers = { Count = 1, [0] = { tile = tile } },
    OnClick = function(self) self.purchased = true; return true end }
game = { AddFlowerPanelObj = obj({ groups = { Count = 1, [0] = group } }),
    OnExitAddFlowerPanel = function() end }
view, actions = menus.inspect(game, player)
assert(view.phase == "add_flower" and view.options[1].tiles[1].order == 1)
assert(actions["add:1"]() and group.purchased)
local settings = { BackToMenuEnd = function(self) self.returned = true end }
game = { EndPanelObj = obj({ infButton = obj() }), GetComponent = function() return settings end,
    OnEndPanelReturnContinue = function(self) self.endless = true end,
    OnExitOverlayPanel = function(self) self.exited = true end }
view, actions = menus.inspect(game, { won = true })
assert(view.result == "victory" and actions.endless() and game.endless)
assert(actions.return_menu() and settings.returned and game.exited)

local inventory = require("aotenjo_agent.inventory")
local sold, moved, confirmed = false, false, false
local artifact_ref = { item = {}, container = { OnSellArtifact = function() sold = true end } }
local gadget_ref = { item = { ShouldHighlightTile = function() return true end,
    GetMaxOnUseNum = function() return 2 end, CanUseOnTiles = function() return true end },
    container = { canUse = true, canDrag = true, TryStartUsingThisGadget = function() game.gadgetUsing = true end,
        OnSellGadget = function() sold = true end } }
local frame = { selectedTiles = list(), confirmButton = { IsInteractable = function() return true end },
    ConfirmGadget = function() confirmed = true end }
local clicks = 0
local panel = obj(frame); panel.activeInHierarchy = false
game = { MoveArtifactOrder = function() moved = true end,
    OnTileContainerClicked = function(self, c)
        clicks = clicks + 1
        if not panel.activeInHierarchy then panel.activeInHierarchy = true else frame.selectedTiles:Add(c) end
    end, GadgetSelectTilePanelObj = panel }
player.CanSellArtifact = function() return true end
local inv = { gm = game, player = player, inventory_refs = { artifacts = { artifact_ref, artifact_ref },
    gadgets = { gadget_ref } }, entries = { ["1:1"] = { tile = tile, container = {} },
    ["2:2"] = { tile = tile, container = {} } } }
assert(not inventory.execute(inv, "move_artifact", 1, "1"))
assert(inventory.execute(inv, "sell_artifact", 1)() and sold)
assert(inventory.execute(inv, "move_artifact", 1, "2")() and moved)
assert(not inventory.execute(inv, "use_gadget", 1, "1:1,1:1"))
assert(inventory.execute(inv, "use_gadget", 1, "1:1,2:2")() and confirmed and clicks == 3)

-- Audit failure must prevent the native action.
main.IsBusy = false; main.loaded = false
response = call("state", "", "", "", 14)
revision = assert(response:match('"revision":(%d+)'))
local append = file.AppendAllText
file.AppendAllText = function() error("disk unavailable") end
bad = call("choose", session2, revision, "resume", 15)
file.AppendAllText = append
assert(bad:find("AUDIT_UNAVAILABLE", 1, true) and not main.loaded)

-- Starter boost is a native overlay that must be handled before the underlying menu.
CS.UIStarterBoostPanel = {}
local boost = { gameObject = obj(), starterHeaderText = { text = "Money" },
    starterDescriptionText = { text = "Gain money" }, IsInteractable = function() return true end,
    OnClicked = function(self) self.clicked = true end }
view, actions = menus.inspect({ StarterBoostPanelObj = obj({ boosts = { Count = 1, [0] = boost } }) }, player)
assert(view.phase == "starter_boost" and view.options[1].id == "boost:1")
assert(actions["boost:1"]() and boost.clicked)

-- The game freezes input at the round-end button until its animation is activated.
CS.GameManager.Instance = manager
player2.inRound = true; player2.CurrentPlayingStage = 3; player2.CurrentAccumulatedScore = 0
manager.IsFrozen = function() return player2.CurrentPlayingStage == 4 end
manager.OnSettle = function()
    player2.CurrentPlayingStage = 4; player2.CurrentAccumulatedScore = 500
    manager:DeselectAllTiles()
end
local end_clicked = false
manager.settleButtonContainer = { gameObject = obj(), mode = 2,
    button = { IsInteractable = function() return true end },
    OnClicked = function() end_clicked = true; player2.inRound = false end }
response = call("state", "", "", "", 19)
revision = assert(response:match('"revision":(%d+)'))
accepted = call("play", session2, revision, "1:1,2:2,3:3,4:4,5:5", 20)
assert(accepted:find('"accepted":true', 1, true))
response = call("state", "", "", "", 22)
assert(response:find('"phase":"round_end"', 1, true) and response:find('"status":"observed"', 1, true))
revision = assert(response:match('"revision":(%d+)'))
accepted = call("choose", session2, revision, "continue", 23)
assert(accepted:find('"accepted":true', 1, true) and end_clicked)

-- The newer end presentation must wait for input and use the native choice handler.
local end_fields = {}
local function mock_kind()
    return { GetField = function(_, name) return { GetValue = function(_, obj) return obj[name] end } end }
end
CS.GameEndVictoryCutscenePlayer = mock_kind()
CS.UIGameEndVictoryPages = mock_kind()
CS.GameEndVictoryChoice = { ReturnToMainMenu = 0, EnterEndlessMode = 1 }
CS.System.Enum = { Parse = function() return 1 end }
CS.System.Reflection = { BindingFlags = {} }
local button = { gameObject = obj(), IsInteractable = function() return true end,
    onClick = { Invoke = function() end } }
local pages = { inputEnabled = false, m_ReturnToMenuButton = button, m_EnterEndlessButton = button,
    SelectChoice = function(self, choice) self.choice = choice end }
CS.GameEndVictoryCutscenePlayer.Instance = { gameObject = obj(), m_Pages = pages,
    victoryContent = { IsVictory = true } }
view, actions = menus.inspect({}, player)
assert(view.phase == "reward")
pages.inputEnabled = true
view, actions = menus.inspect({}, player)
assert(view.phase == "run_end" and view.result == "victory")
local selected = ""
pages.m_EnterEndlessButton = { gameObject = obj(), IsInteractable = function() return true end,
    onClick = { Invoke = function() selected = "endless" end } }
pages.m_ReturnToMenuButton = { gameObject = obj(), IsInteractable = function() return true end,
    onClick = { Invoke = function() selected = "menu" end } }
view, actions = menus.inspect({}, player)
assert(actions.endless() and selected == "endless")
CS.GameEndVictoryCutscenePlayer.Instance.victoryContent.IsVictory = false
view, actions = menus.inspect({}, player)
assert(view.result == "defeat" and not actions.endless and actions.return_menu())
assert(selected == "menu")

-- A full selection enables confirmation even when no further tiles can be selected.
CS.GameEndVictoryCutscenePlayer.Instance = nil
CS.UIDeleteTileShopPanel = mock_kind()
local selected_tile = { gameObject = obj(), tile = tile, selected = true,
    CanDeselect = function() return true end, CanSelect = function() return false end }
local delete_data = { GetDeleteAmount = function() return 1 end, GetPrice = function() return 2 end }
local delete_panel = { containers = { Count = 1, [0] = selected_tile }, data = delete_data,
    CanSelect = function() return false end, OnDelete = function(self) self.done = true end }
view, actions = menus.inspect({ TileDeletePanelObj = obj(delete_panel) }, player)
assert(view.phase == "tile_delete" and view.required_count == 1 and view.options[2].enabled)
assert(actions.delete() and delete_panel.done)
local pack = { gameObject = obj(), pack = { count = 1, price = 3 },
    countText = { text = "x1" }, OnClick = function(self) self.done = true end }
local modify_panel = { containers = { Count = 1, [0] = selected_tile },
    packContainers = { Count = 1, [0] = pack }, CanSelect = function() return false end }
view, actions = menus.inspect({ TileModifyPanelObj = obj(modify_panel) }, player)
assert(view.phase == "tile_modify" and view.options[2].enabled)
assert(actions["pack:1"]() and pack.done)
local variant = { Name = "Corrupted", BaseType = { Name = "TileAddShopDestination" } }
dest.GetType = function() return variant end
local variant_path = { CanChoose = true, Choice = { IsInteractable = function() return true end },
    destinations = { Count = 1, [0] = dest }, Items = { Count = 1, [0] = { IsLocked = false, IsDestination = true } },
    OnSelection = function() end }
view = menus.inspect({ PathSelectionPanelObj = obj({ CanChoose = true, Left = variant_path }) }, player)
assert(view.options[1].destination_type == "TileAddShopDestination" and view.options[1].variant_type == "Corrupted")

-- Incomplete tile previews must not block the rest of a shop.
CS.UIAddTileShopPanel = {}
local broken = { ToString = function() error("uninitialized tile") end }
local group2 = { gameObject = obj(), purchased = false, price = 2,
    tileContainers = { Count = 2, [0] = { tile = broken, gameObject = obj() }, [1] = { tile = tile, gameObject = obj() } },
    OnClick = function() return true end }
view, actions = menus.inspect({ TileAddPanelObj = obj({ groups = { Count = 1, [0] = group2 } }) }, player)
assert(view.phase == "tile_add" and view.options[1].label:find("Unknown tile", 1, true))
assert(actions["add:1"]())
group2.tileContainers[0].gameObject.activeInHierarchy = false
group2.tileContainers[1].gameObject.activeInHierarchy = false
view, actions = menus.inspect({ TileAddPanelObj = obj({ groups = { Count = 1, [0] = group2 } }) }, player)
assert(not actions["add:1"] and actions.leave)

-- Settled-tile gadgets must use the settled-tile click path.
local used_settled = false
local settled_item = { GetMaxOnUseNum = function() return 1 end,
    CanUseOnSettledTiles = function() return true end, ShouldHighlightTile = function() return true end }
local settled_container = { tile = tile }
local settled_game = { OnSettledTileClicked = function(_, c) assert(c == settled_container); used_settled = true end }
local settled_ref = { item = settled_item, container = { canUse = true, canDrag = true,
    TryStartUsingThisGadget = function() settled_game.gadgetUsing = true end } }
local settled_ctx = { gm = settled_game, player = player, inventory_refs = { gadgets = { settled_ref } },
    gadget_entries = { ["s1:1"] = { tile = tile, container = settled_container, settled = true } } }
local exposed = { gadgets = {{ index = 1, can_use = true, max_targets = 1 }} }
inventory.targets(exposed, settled_ctx.inventory_refs, settled_ctx.gadget_entries, player)
assert(exposed.gadgets[1].targets[1] == "s1:1")
assert(inventory.execute(settled_ctx, "use_gadget", 1, "s1:1")() and used_settled)

local knowledge = require("aotenjo_agent.knowledge")
assert(knowledge.yaku_name("DuanYao: -12345") == "DuanYao")
assert(knowledge.yaku_name("custom_yaku:example: 123") == "custom_yaku:example")
assert(knowledge.yaku_name({ ToString = function() return "PingHu" end }) == "PingHu")
-- Multi-target mode may already be open when the gadget is activated.
local picked, confirmed = {}, false
local frame = { selectedTiles = { Count = 0 }, confirmButton = { IsInteractable = function() return true end },
    ConfirmGadget = function() confirmed = true end }
local multi_game = { GadgetSelectTilePanelObj = obj(frame),
    OnTileContainerClicked = function(_, c)
        if picked[c] then picked[c] = nil; frame.selectedTiles.Count = frame.selectedTiles.Count - 1
        else picked[c] = true; frame.selectedTiles.Count = frame.selectedTiles.Count + 1 end
    end,
    ExitUseGadgetMode = function() error("Unexpected exit") end }
local multi_item = { GetMaxOnUseNum = function() return 4 end, ShouldHighlightTile = function() return true end,
    CanUseOnTiles = function(_, list) return list.Count == 3 end }
local multi_ref = { item = multi_item, container = { canUse = true, canDrag = true,
    TryStartUsingThisGadget = function() multi_game.gadgetUsing = multi_item end } }
local multi_ctx = { gm = multi_game, player = player, inventory_refs = { gadgets = { multi_ref } },
    gadget_entries = { ["1:1"] = { tile = tile, container = {} }, ["2:2"] = { tile = tile, container = {} },
        ["3:3"] = { tile = tile, container = {} } } }
assert(inventory.execute(multi_ctx, "use_gadget", 1, "1:1,2:2,3:3")() and confirmed)
-- Visible event effects and boss disclosures are read without changing game state.
local observations = require("aotenjo_agent.observations")
CS.UILocalizationManager = { GetLocalizedText = function(k) return "wrong_ui_table_" .. k end }
CS.GameLocalizationManager = { GetLocalizedText = function(k) return "localized_" .. k end }
local material = { GetRegName=function() return "copper" end, IsDebuff=function() return false end,
    GetDescription=function(self,loc,p) return loc("bonus") .. "+20符" end }
local props = observations.properties({material=material}, player)
assert(props.material.key == "copper" and props.material.description:match("20"))
local native_boss = { name="Lossless",GetType=function() return {Name="LosslessBoss"} end,
    GetDescription=function(self,p,loc) return loc("boss") end }
local native_player = {Level=16,currentBoss=native_boss,upcomingBosses={Count=3,[0]="Straightless",[1]="Unyielding",[2]="Sightless"}}
local info=observations.boss(native_player)
assert(#info.inherited==3 and info.inherited[1]=="Straightless" and not info.harder)
native_boss.GetType=function() return {Name="LosslessHarderBoss"} end
assert(observations.boss(native_player).harder)
local free_event = {name="gadgets_shop",eventName="unguarded",onSale=false,
    GetType=function() return {Name="Unguarded",BaseType={Name="GadgetsShopDestination"}} end,
    GetEventName=function() return "unguarded" end,
    GetDescription=function(self,loc) return loc("event") end,
    GetSaleDescription=function(self,loc) return loc("free") end}
local event=observations.destination(free_event)
assert(event.variant_type=="Unguarded" and event.sale_description=="localized_free")
local rich_pack={gameObject=obj(),pack={count=1,price=0,bluePrint={material=material}},countText={text="x1"},OnClick=function()return true end}
view=menus.inspect({TileModifyPanelObj=obj({containers={Count=1,[0]=selected_tile},packContainers={Count=1,[0]=rich_pack}})},player)
assert(view.options[2].blueprint.material.key=="copper")
-- Full-deck summaries aggregate public properties without exposing a draw order.
local summary_tile={GetCategory=function() return "Wan: 0" end,GetOrder=function()return 2 end,
    GetBaseFu=function() return 8 end,properties={material=material,IsDebuffed=function()return false end}}
local source=list();source:Add(summary_tile);source:Add(summary_tile)
local empty=list()
local summary_player={Level=2,CurrentPlayingStage=0,GetAllTiles=function()return source end,
    GetRiverTiles=function()return empty end,GetAccumulatedPermutation=function()return nil end,
    GetLearntYakus=function()return {Length=0} end,GetSkillSet=function()return {} end}
local data=knowledge.read(summary_player,{})
assert(#data.tile_templates==1 and data.tile_templates[1].total==2)
assert(data.tile_templates[1].property_keys.material=="copper" and data.deck_debuffs==0)
local lv=3
local ys={Length=2,[0]="Base",[1]="PingHu"}
local skills={GetLevel=function(_,y) if y=="Base" then return 1 end return lv end,
    CalculateFan=function(_,y,n,extra) return n+extra end}
summary_player.GetSkillSet=function() return skills end
summary_player.GetMaxPlayingStage=function() return 4 end
summary_player.GetYakuMultiplier=function() return 2 end
summary_player.GetLearntYakus=function() return ys end
local current=knowledge.read(summary_player,{{category="Wan: 0",order=2,base_fu=8,properties={material={key="copper"}}}})
assert(current.tile_templates[1].unseen==1 and current.level_status.complete)
assert(current.yaku_levels[2].level==3 and current.yaku_levels[2].fan_by_blocks[4]==8)
lv=4
assert(knowledge.read(summary_player,{}).yaku_levels[2].level==4)
skills.GetLevel=function() error("binding unavailable") end
local degraded=knowledge.read(summary_player,{})
assert(not degraded.level_status.complete and #degraded.level_status.missing==2)
assert(#degraded.fan_hints==2 and degraded.fan_hints[2].fan_by_blocks[3]==6)
local fallback={GetLevel=function()return 7 end}
local oldMap=CS.Aotenjo.YakuTester.InfoMap
CS.Aotenjo.YakuTester.InfoMap={Base=fallback,get_Item=function(_,y) assert(y=="PingHu");return fallback end}
local retried=knowledge.read(summary_player,{})
assert(retried.level_status.complete and retried.yaku_levels[2].level==7)
CS.Aotenjo.YakuTester.InfoMap=oldMap
-- Current-chapter preview reads stored names and registered objects only.
local observations_v103=require("aotenjo_agent.observations")
local oldBosses=CS.Bosses
CS.Bosses={Undefeatable={GetDescription=function()return "三倍目标" end},
    Lossless={GetDescription=function()return "继承" end},
    Heartless={GetDescription=function(_,player,loc)return loc("boss_Heartless_description")end}}
local upcoming={Count=4,[0]="Uncomplete",[1]="Heartless",[2]="Unyielding",[3]="Undefeatable"}
local preview_player={Level=13,upcomingBosses=upcoming,HarderBossesEnabled=function()return false end,
    GetNextBoss=function()error("不应生成或重抽")end}
local preview=observations_v103.boss_preview(preview_player)
assert(preview.name=="Undefeatable" and preview.level==16 and preview.visible)
assert(preview.description=="三倍目标" and upcoming.Count==4)
preview_player.Level=5
assert(observations_v103.boss_preview(preview_player).description=="localized_boss_Heartless_description")
preview_player.Level=13
upcoming[3]="Lossless"
preview=observations_v103.boss_preview(preview_player)
assert(#preview.inherited==3 and preview.inherited[1]=="Uncomplete")
upcoming.Count=3
assert(observations_v103.boss_preview(preview_player)==nil)
upcoming.Count=4;upcoming[3]="Uncomplete"
CS.Bosses.BossList={Length=1,[0]={name="Uncomplete",GetDescription=function()return "首次种类压制"end}}
CS.Bosses.FinalBossList={Length=0}
assert(CS.Bosses.Uncomplete==nil)
assert(observations_v103.boss_preview(preview_player).description=="首次种类压制")
CS.Bosses=oldBosses
-- The mini-brush follow-up waits for the next frame and submits the native
-- option once, bound to the exact pending gadget and tile.
local inv_v103=require("aotenjo_agent.inventory")
local oldUnity=CS.UnityEngine
local submitted=0
local gadget_ptr,tile_ptr={},{}
local native_option={gameObject={GetComponent=function()return {onSubmitEvent={Invoke=function()submitted=submitted+1 end}}end}}
local native_panel={containers={[0]=native_option},IsPendingUse=function(_,g,t)return g==gadget_ptr and t==tile_ptr end,
    GetComponent=function()return {interactable=true}end}
CS.UnityEngine={Time={frameCount=10,realtimeSinceStartup=1},Object={FindObjectOfType=function()return native_panel end},CanvasGroup={}}
CS.MiniBrushSelectionPanel={};CS.AotenjoSelectable={}
inv_v103.brush_followup={item=gadget_ptr,tile=tile_ptr,category="Wan",frame=10,started=1}
inv_v103.step();assert(submitted==0)
CS.UnityEngine.Time.frameCount=11
inv_v103.step();inv_v103.step();assert(submitted==1)
inv_v103.brush_followup=nil
CS.UnityEngine=oldUnity
local dart_item={GetNameKey=function()return "artifact_dart_name" end,GetSellingPrice=function()return 3 end,
    Serialize=function()return "1"end,GetDescription=function(_,loc)
      assert(type(loc)=="function");return loc("artifact_dart_description")
    end}
local dart_player={CanSellArtifact=function()return true end,IsArtifactDebuffed=function()return false end,
    GetArtifactLimit=function()return 8 end,GetGadgetLimit=function()return 6 end}
local inventory_probe=inv_v103.inspect({MainArtifactBox={HeldArtifactContainers={Count=1,[0]={artifact=dart_item}}}},dart_player)
assert(inventory_probe.artifacts[1].target_suit=="Suo")
assert(inventory_probe.artifacts[1].description=="localized_artifact_dart_description")
assert(inventory_probe.artifact_capacity==8 and inventory_probe.artifact_free_slots==7)
