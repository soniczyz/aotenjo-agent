local json = require("aotenjo_agent.json")
local flow = require("aotenjo_agent.flow")
local observations = require("aotenjo_agent.observations")
local M = {}
local function active(object)
    return object ~= nil and object.activeInHierarchy == true
end
local function component(object, kind)
    return object:GetComponent(typeof(kind))
end
local function enum_name(value)
    local name = tostring(value or ""):match("^%s*([^:]+)") or ""
    return (name:gsub("%s+$", ""))
end
local function text_of(label)
    return label and tostring(label.text or "") or ""
end
local function price_of(label)
    local text = text_of(label):gsub("<[^>]+>", "")
    return tonumber(text:match("%d+"))
end
local function add(view, actions, option, action)
    view.options[#view.options + 1] = option
    actions[option.id] = action
end
local function single(phase, id, label, action)
    local view = { phase = phase, options = json.array() }
    local actions = {}
    add(view, actions, { id = id, kind = "continue", label = label }, action)
    return view, actions
end
local function destination_label(destination)
    if not destination then return "" end
    local name = tostring(destination.name or "")
    local event = tostring(destination.eventName or "")
    if event ~= "" and event ~= name then return name .. " / " .. event end
    return name
end
local function path_option(view, actions, path, id)
    if not path or not path.CanChoose or not path.Choice or not path.Choice:IsInteractable() or
        not path.destinations or path.destinations.Count == 0 then return end
    local items = path.Items
    if not items or items.Count == 0 or items[0].IsLocked or not items[0].IsDestination then return end
    local destination = path.destinations[0]
    local ok, kind, variant = pcall(function()
        local t = destination:GetType()
        local original = tostring(t.Name)
        while t and not tostring(t.Name):match("Destination$") do t = t.BaseType end
        return t and tostring(t.Name) or original, original
    end)
    local visible = json.array()
    for i = 0, path.destinations.Count - 1 do
        local item = path.Items[i]
        if item and not item.IsLocked and item.IsDestination then
            local good, info = pcall(observations.destination, path.destinations[i])
            if good then visible[#visible+1] = info end
        end
    end
    local first = visible[1] or {}
    add(view, actions, {
        destinations = visible, event_name = first.event_name, on_sale = first.on_sale,
        description = first.description, sale_description = first.sale_description,
        id = id, kind = "path", label = destination_label(destination),
        destination_type = ok and tostring(kind) or "unknown",
        variant_type = ok and variant ~= kind and tostring(variant) or nil
    }, function() path:OnSelection(); return true end)
end
function M.main()
    local main = CS.MainMenu._instance
    if main and active(main.dataCollectionDialog) then return nil, nil, main end
    local unlock = main and main.UnlockInfoPanel or nil
    if unlock and unlock.isActiveAndEnabled then
        local name = "Unlock notification"
        pcall(function() if unlock.unlockable then name = tostring(unlock.unlockable:GetRegName()) end end)
        local view, actions = single("unlock_notice", "continue", name,
            function() unlock:OnPointerClick(nil); return true end)
        return view, actions, main
    end
    local ok, ready = pcall(function()
        return main and active(main.gameObject) and active(main.continueButton) and
            not main.IsBusy and not CS.MainMenu.IsRestartRelayActive
    end)
    local flow_ok, v, a, owner = pcall(flow.main, main)
    if not flow_ok then return nil, nil, main, tostring(v) end
    if v then return v, a, owner or main end
    if ok and ready then
        local view, actions = single("main_menu", "resume", "Resume saved game",
            function() main:LoadGame(); return true end)
        return view, actions, main
    end
    return nil, nil, nil
end
function M.inspect(gm, player)
    local end_view, end_actions = flow.end_presentation()
    if end_view then return end_view, end_actions or {} end
    if active(gm.StarterBoostPanelObj) then
        local panel = component(gm.StarterBoostPanelObj, CS.UIStarterBoostPanel)
        local view, actions = { phase = "starter_boost", options = json.array() }, {}
        if panel and panel.boosts then
            for i = 0, panel.boosts.Count - 1 do
                local boost = panel.boosts[i]
                if boost and active(boost.gameObject) and boost:IsInteractable() then
                    add(view, actions, { id = "boost:" .. tostring(i + 1), kind = "starter_boost",
                        label = text_of(boost.starterHeaderText), description = text_of(boost.starterDescriptionText) },
                        function() boost:OnClicked(); return true end)
                end
            end
        end
        return view, actions
    end
    local enhanced, actions = flow.inspect(gm, player)
    if enhanced then return enhanced, actions end
    if active(gm.EndPanelObj) then
        local view, actions = { phase = "run_end", result = player.won and "victory" or "defeat",
            options = json.array() }, {}
        local panel = component(gm.EndPanelObj, CS.UIEndPanel)
        if panel and player.won and active(panel.infButton) then
            add(view, actions, { id = "endless", kind = "end" },
                function() gm:OnEndPanelReturnContinue(); return true end)
        end
        local settings = gm:GetComponent(typeof(CS.UISettingsManager))
        if panel and settings then
            add(view, actions, { id = "return_menu", kind = "end" }, function()
                if player.won then gm:OnExitOverlayPanel() end
                settings:BackToMenuEnd(); return true
            end)
        end
        return view, actions
    end
    if active(gm.MoneySettlePanelObj) then
        return single("money", "continue", "Continue", function() gm:OnSettleMoney(); return true end)
    end
    if active(gm.UpgradeYakuPackPanelObj) then
        local panel = component(gm.UpgradeYakuPackPanelObj, CS.UIUpgradeYakuPackPanel)
        local view, actions = { phase = "upgrade", options = json.array() }, {}
        if panel and panel.buttons then
            for i = 0, panel.buttons.Count - 1 do
                local button = panel.buttons[i]
                if button and active(button.gameObject) and button.fromPack and button.toPack then
                    add(view, actions, {
                        id = "upgrade:" .. tostring(i + 1), kind = "upgrade",
                        label = tostring(button.fromPack:GetNameKey()) .. " -> " .. tostring(button.toPack:GetNameKey())
                    }, function() button:Confirm(); return true end)
                end
            end
        end
        return view, actions
    end
    if active(gm.PathSelectionPanelObj) then
        local panel = component(gm.PathSelectionPanelObj, CS.UIPathSelectionPanel)
        local view, actions = { phase = "path", options = json.array() }, {}
        if panel and panel.CanChoose then
            path_option(view, actions, panel.Left, "left")
            path_option(view, actions, panel.Right, "right")
        end
        return view, actions
    end
    local shop = active(gm.ArtifactShopPanelObj) and component(gm.ArtifactShopPanelObj, CS.UIArtifactShopPanelContainer) or nil
    if shop and shop.IsOpeningPack then return { phase = "reward", options = json.array() }, {} end
    for _, item in ipairs({
        {"GadgetShopPanelObj", "gadget_shop", "OnExitGadgetShopPanel"},
        {"TileDeletePanelObj", "tile_delete", "OnExitTileDeleteShopPanel"},
        {"TileAddPanelObj", "tile_add", "OnExitAddTilePanel"},
        {"TileModifyPanelObj", "tile_modify", "OnExitModifyTileShopPanel"},
        {"WastelandPanelObj", "wasteland", "ExitWastelandPanel"},
        {"BossInfoPanelObj", "boss_info", "OnExitBossInfoPanel"}
    }) do
        if active(gm[item[1]]) then
            local method = item[3]
            return single(item[2], "continue", "Continue without selecting items",
                function() gm[method](gm); return true end)
        end
    end
    for _, field in ipairs({
        "MiniBrushPanelObj", "FishingRodPanelObj", "ScarletChooseMainCategoryPanelObj",
        "GadgetSelectTilePanelObj", "AddFlowerPanelObj", "PirateChestPanelObj"
    }) do
        if active(gm[field]) then return { phase = "unsupported_event", options = json.array() }, {} end
    end
    if active(gm.ArtifactShopPanelObj) then
        local view, actions = { phase = "shop", options = json.array() }, {}
        if not shop then return view, actions end
        if shop.artifactDisplays then
            for i = 0, shop.artifactDisplays.Length - 1 do
                local display = shop.artifactDisplays[i]
                if display and active(display.gameObject) and display.artifact and
                    (enum_name(display.CurrentState):upper() == "PURCHASABLE" or tostring(display.CurrentState) == "0") then
                    local price = price_of(display.textArtifactPrice)
                    if price then
                        local artifact = display.artifact
                        local list = CS.System.Collections.Generic.List(CS.Aotenjo.Artifact)()
                        list:Add(artifact)
                        local space = player:CanInsertArtifacts(list) or artifact:CanBeBoughtWithoutSlotLimit(player)
                        local can_obtain = artifact:CanObtainBy(player)
                        local allowed = space and can_obtain
                        add(view, actions, {
                            id = "buy:" .. tostring(i + 1), kind = "artifact",
                            label = text_of(display.textArtifactName),
                            description = text_of(display.textArtifactDescription),
                            key = tostring(artifact:GetNameKey()), rarity = enum_name(artifact:GetRarity()),
                            price = price, affordable = price <= player:GetMoney(), enabled = allowed == true,
                            has_space = space == true, can_obtain = can_obtain == true,
                            affix = tostring(display.affix)
                        }, allowed and function()
                            local result = gm:OnSelectedArtifact(artifact, false, display.affix)
                            if result ~= 0 then return false end
                            display:SetPurchased(artifact)
                            return true
                        end or nil)
                    end
                end
            end
        end
        flow.books(view, actions, shop, player)
        add(view, actions, { id = "leave", kind = "continue", label = "Leave shop" },
            function() gm:OnExitArtifactShopPanel(); return true end)
        return view, actions
    end
    return nil, nil
end
function M.round_end(gm)
    return single("round_end", "continue", "End round", function()
        local control = gm.settleButtonContainer
        if not control or not control.button or not control.button:IsInteractable() or gm:OnOverlay() then return false end
        control:OnClicked()
        return true
    end)
end
return M



